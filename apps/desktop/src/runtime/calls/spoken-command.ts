// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026: "Hey Autark, call Thomas … Join Meeting so und so …
// Send to Task oder Send to Autark … eine KI, die wirklich wartet, bis ich fertig gesprochen habe"): a call, a meeting to
// join, a request that is finished, a stop, a question back – or `more`: go on listening. The phone asks at each pause with
// what was said so far (`final` false) and once more after a long silence (`final`).
// The order is what is sure first: the stop word, the send words at the end, an exact name with nothing else around it. Only
// the rest goes to the company's small helper model (the decision hub, purpose 'route'), with the people and rooms in front
// of it. Whatever is not sure is asked back, never guessed: the wrong person's phone would ring.
// Names that sound alike: the words come from a recognizer, which writes "Tomas" for Thomas and knows no Maier from Meyer.
// So names are compared by sound (soundOf), and two that sound the same are asked back even when one is spelled as heard.
// Owns: that reading. Never: starts a call, creates a task, posts or keeps the words (the phone acts, calls.auto's line
// is not written for these: "call Thomas" is no message to Thomas).

import type { SpokenAsk, SpokenCommand } from '../../shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { NameDeps } from '../chat/titles.ts';
import { callTargets, type CallTarget } from './auto-target.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log'>>;

export interface SpokenInput {
  words: string;
  /** The person has been quiet for long: no more comes. */
  final?: boolean;
  /** The words answer this question back. */
  asked?: SpokenAsk;
}

const PICK_TIMEOUT_MS = 8_000;
/** A command is short; what is longer is a request, whatever verb stands in it. */
const COMMAND_WORDS = 14;
/** The verb stands near the start ("could you please call …") or at the very end ("ich will Thomas anrufen"). */
const LEAD = 5;
/** How many names a question back says aloud. */
const ASK_NAMES = 3;

const UNFINISHED = 'Not finished: the sentence breaks off, more is coming';
const REQUEST = 'No call: a request, task or message for the agents';
const QUESTION = 'What do the words ask for?';
const INSTRUCTIONS = 'The person said the words below to their phone after its wake word; a speech recognizer wrote them down, so names may be misspelled. Pick the chat they want to call or the meeting they want to join: an agent they name, a group they name or describe (e.g. "the programmers"), a meeting room. Pick the request when they want something done, even when a person is named in it ("call Thomas back tomorrow and send him the offer"). Pick "not finished" when the sentence plainly breaks off. Answer none when you would have to guess between two chats: calling the wrong person is worse than asking.';

const STOP = new Set(['stop', 'stopp', 'abbrechen', 'abbruch', 'cancel']);
const CALL = new Set(['call', 'ring', 'phone', 'dial', 'ruf', 'rufe', 'ruft', 'anrufen', 'anruf', 'telefonieren', 'telefonier', 'telefoniere']);
const JOIN = new Set(['join', 'beitreten', 'tritt', 'trete', 'enter']);
const MEETING = new Set(['meeting', 'meetings', 'besprechung', 'konferenz', 'raum', 'room', 'standup', 'daily']);
/** Words around a name that say nothing of their own. */
const FILLER = new Set([...CALL, ...JOIN, ...MEETING, 'please', 'bitte', 'mal', 'jetzt', 'now', 'an', 'the', 'a', 'den', 'die', 'das', 'dem', 'der', 'ich', 'i', 'will',
  'want', 'to', 'mochte', 'mit', 'with', 'can', 'could', 'you', 'kannst', 'du', 'me', 'mich', 'in', 'ins', 'bei', 'dann', 'then', 'so', 'okay', 'ok', 'und', 'and', 'would', 'like', 'zu', 'zum', 'zur', 'im', 'hey', 'autark']);

function plain(text: string): string[] {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}+/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** How a word sounds, German or English, roughly: the same for the spellings a recognizer mixes up. */
export function soundOf(word: string): string {
  return plain(word).join('')
    .replace(/sch|sh/g, 's').replace(/ph/g, 'f').replace(/th|dt/g, 't').replace(/ck|c|q/g, 'k').replace(/tz|z/g, 's')
    .replace(/ai|ei|ey|ay/g, 'ai').replace(/ie|ee|y/g, 'i').replace(/v|w/g, 'f').replace(/([aeiou])h/g, '$1').replace(/(.)\1+/g, '$1');
}

/** The names said as whole words, by their sound: each target with where its name stands. */
function heardNames(said: readonly string[], targets: readonly CallTarget[]): { target: CallTarget; from: number; count: number }[] {
  const sounds = said.map(soundOf);
  const hits: { target: CallTarget; from: number; count: number }[] = [];
  for (const target of targets) {
    const name = plain(target.name).map(soundOf);
    if (!name.length || name.join('').length < 2) continue;
    // a full name is also called by its first word: "Thomas" for "Thomas Berger"
    for (const count of new Set([name.length, 1])) {
      if (count === 1 && (name[0].length < 3 || FILLER.has(plain(target.name)[0]))) continue;
      const from = sounds.findIndex((_, at) => name.slice(0, count).every((sound, n) => sounds[at + n] === sound));
      if (from >= 0) { hits.push({ target, from, count }); break; }
    }
  }
  // "Thomas Berger" said in full is not also a hit for the "Thomas" beside him
  const most = Math.max(0, ...hits.map((hit) => hit.count));
  return hits.filter((hit) => hit.count === most);
}

/** The words end with "send to Autark" / "send to task" ("schick das an Autark", "als Aufgabe senden"): what stands before them, else undefined. Phrases that hardly end a request by themselves. */
export function sendWords(words: string): string | undefined {
  const text = words.trim().replace(/[\s.!?…,;:–-]+$/u, '');
  const said = /^(?<text>.*?)[\s.,;:!?–-]*\b(?:und\s+|and\s+)?(?:(?:send|sent|sende|senden|schick|schicke|schicken|cent)\s+(?:(?:it|this|that|es|das|dies)\s+)?(?:to|two|too|tu|an|zu|als|as)\s+(?:(?:the|a|den|die|eine)\s+)?(?<to>\p{L}+(?:[\s-]\p{L}+)?)|(?:an\s+(?<an>\p{L}+(?:[\s-]\p{L}+)?)|als\s+(?<als>aufgabe))\s+(?:senden|schicken|abschicken))$/isu.exec(text);
  const groups = said?.groups;
  if (!groups) return undefined;
  const to = plain(groups.to ?? groups.an ?? groups.als ?? '').join('');
  return isAutark(to) || /^(tasks?|aufgaben?)$/.test(to) ? groups.text.trim() : undefined;
}

/** "autark" as recognizers write it: autark, autarc, auto arc, otark, au tark. */
function isAutark(word: string): boolean {
  return /^(au|o|ou|au?to|h?au)t{0,2}h?(ark|arc|ak|arg|arch|aark|arck|arks)$/.test(word) || word === 'autarkt';
}

function stops(words: string): boolean {
  const last = plain(words.replace(/[\s.!?…,;]+(bitte|please)[\s.!?…]*$/iu, '').split(/[.!?…,;]+/u).filter((part) => part.trim()).at(-1) ?? '');
  return last.length === 1 && STOP.has(last[0]);
}

function verb(said: readonly string[]): 'call' | 'join' | undefined {
  if (said.length > COMMAND_WORDS) return undefined;
  const near = [...said.slice(0, LEAD), ...said.slice(-1)];
  if (near.some((word) => JOIN.has(word))) return 'join';
  if (near.some((word) => CALL.has(word))) return 'call';
  return undefined;
}

const act = (kind: 'call' | 'join', target: CallTarget): SpokenCommand => ({ kind, conversationId: target.id, name: target.name });
const ask = (kind: 'call' | 'join', targets: readonly CallTarget[]): SpokenCommand => ({ kind: 'ask', action: kind, among: targets.slice(0, ASK_NAMES).map((target) => ({ conversationId: target.id, name: target.name })) });

/** What the words ask for (see the header). */
export async function spokenCommand(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>): Promise<SpokenCommand> {
  const words = input.words.trim();
  if (stops(words)) return { kind: 'stop' };
  const all = callTargets(s, chats, running);
  if (input.asked) return answered(s, input, input.asked, all);
  const rest: SpokenCommand = input.final ? { kind: 'request', text: words } : { kind: 'more' };
  const before = sendWords(words);
  if (before !== undefined) return before ? { kind: 'send', text: before } : rest;
  const said = plain(words);
  if (!said.length) return rest;
  const wants = verb(said);
  if (!wants && (!input.final || said.length > COMMAND_WORDS)) return rest;
  // a meeting to join is a room or a call that runs now; a name that is none of these is still found below, among all
  const meetings = all.filter((target) => target.room || running.has(target.id));
  const hits = heardNames(said, wants === 'join' && heardNames(said, meetings).length ? meetings : all);
  if (wants && hits.length) {
    const named = new Set(hits.flatMap((hit) => said.slice(hit.from, hit.from + hit.count)));
    if (said.every((word) => FILLER.has(word) || named.has(word))) return hits.length === 1 ? act(wants, hits[0].target) : ask(wants, hits.map((hit) => hit.target));
  }
  if (wants === 'join' && !hits.length && said.every((word) => FILLER.has(word))) { // "join the meeting": the one that runs
    const now = all.filter((target) => running.has(target.id));
    if (now.length === 1) return act('join', now[0]);
    if (input.final && meetings.length) return ask('join', now.length ? now : meetings);
    if (!input.final) return rest;
  }
  const kindOf = (target: CallTarget) => wants ?? (target.room || running.has(target.id) ? 'join' : 'call');
  const answer = await judged(s, words, all, input.final === true);
  if (answer.pick) return answer.sure ? act(kindOf(answer.pick), answer.pick) : input.final ? ask(kindOf(answer.pick), [answer.pick, ...(answer.second ? [answer.second] : [])]) : rest;
  if (answer.request || !wants || !input.final) return rest;
  return ask(wants, hits.map((hit) => hit.target)); // a call was asked for, but whom? With no name: the phone asks who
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
  }
  if (!said.length || !input.final) return { kind: 'more' };
  const answer = await judged(s, input.words, among.length ? among : all, true);
  return answer.pick && answer.sure ? act(asked.action, answer.pick) : { kind: 'request', text: input.words.trim() };
}

/** The helper model's reading: a chat, a request, or nothing it would stand by. No model, no answer in time: nothing. */
async function judged(s: S, words: string, targets: readonly CallTarget[], final: boolean): Promise<{ pick?: CallTarget; second?: CallTarget; sure?: boolean; request?: boolean }> {
  let ready = false;
  try { ready = targets.length > 0 && s.decisions.available(); } catch { ready = false; }
  if (!ready) return {};
  try {
    const result = await s.decisions.decide({
      purpose: 'route', type: 'choice', explain: true, timeoutMs: PICK_TIMEOUT_MS, question: QUESTION, instructions: INSTRUCTIONS,
      options: [...targets.map((target) => target.label), REQUEST, ...(final ? [] : [UNFINISHED])], context: `The person said: "${words}"`,
    });
    const of = (label: string | undefined) => targets.find((target) => target.label === label?.trim());
    return { pick: of(result.choice), second: of(result.second?.choice), sure: result.outcome === undefined || result.outcome === 'choice', request: result.choice?.trim() === REQUEST };
  } catch (error) {
    s.log?.warn('spoken command not judged', { error: String(error) });
    return {};
  }
}
