// What the words after "Hey Autark" ask for (Stanislaus, 22.12.2026: "Hey Autark, call Thomas … Join Meeting so und so …
// eine KI, die wirklich wartet, bis ich fertig gesprochen habe"; "in German or other language … wie 'ne Alexa … und dann geht's
// zu denen, die es brauchen"): a call, a meeting to join, something to pass on, to do or to note, a request that is finished, a
// stop, a question back – or `more`: go on listening. The phone asks at each pause with what was said so far (`final` false)
// and once more after a long silence (`final`).
// A small model reads the whole sentence, in any language, with this person's chats and open tasks in front of it
// (spoken-model.ts). Three things never wait for it, because they are sure as they stand: the stop word, the end word as the
// last one, and an exact name with nothing but a call around it – each also as a recognizer bends it (spoken-words.ts). Without
// a model these still work, and all other words are kept as a request.
// What the reading leads to is decided here, not by the model. What is not sure rings nobody: it is asked back, because the
// wrong phone would ring. Names that sound alike are asked back however sure the model is: the words come from a recognizer,
// which writes "Tomas" for Thomas and knows no Maier from Meyer, so names are compared by sound (soundOf). The answer to that
// question is held to the same: "Anna Meyer" still names both, "the second one" or "the one who does the taxes" names one. And a
// name in it counts by itself only when nothing else was said: "not Thomas" has his name in it too (review of PR 977, 23.12.2026).
// "Call whom?" – "tell Clara I am late" is no answer but a new wish, and is read as one: Clara is told, her phone does not ring.
// A name that nobody said, or that a "no" stands behind, rings only when the model is very sure of it, or is asked back (unheard). Of an
// order that was taken back nothing is kept as a dictation, neither its reason: "Call Thomas. It is about the offer. No, wait, Clara."
// Something to pass on or to note, and a short thing to do, need no end word: the phone sends them once it stays quiet
// (SpokenTurn.NOTE_MS). A longer request waits for the end word, and talk that was not meant for the phone is only kept there.
// A task is never asked back by its title: a locked phone would show it to anybody. Unsure, it goes without a place, and the
// team's router finds who it is for, as for every line without one.
// A phone that could not make out its name (doubt) gets a deed only when the reading says that the words were for it; the same
// reading then says what they want. One that knows its name by the sound, though the words hold only what a recognizer made of it
// (called), gets them read without that. A locked phone, which anybody may be talking to, gets `hold` on all that could go out unless
// every reading of it said that it is harmless: no model, no answer, words too long to be read whole are held as well. The words
// cannot talk their way out of it: the model only names a kind of harm, and what follows from it is decided here.
// Owns: that decision. Never: starts a call, creates a task, posts or keeps the words (the phone acts, calls.auto's line
// is not written for these: "call Thomas" is no message to Thomas).

import type { SpokenAsk, SpokenCommand, SpokenJudged, SpokenMeant, SpokenTo } from '../../shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { NameDeps } from '../chat/titles.ts';
import { dayZone } from '../day/clock.ts';
import { othersRead } from '../tasks/thread.ts';
import { callTargets, type CallTarget } from './auto-target.ts';
import { spokenPlaces, TOTAL_MS, type ReadSpoken } from './spoken-model.ts';
import type { ReadingAsk, SpokenPlace, SpokenReading } from './spoken-reading.ts';
import { COMMAND_WORDS, ended, FILLER, lastSentence, nearlyEnded, notes, opened, pieces, plain, RINGS, soundOf, STOP_WORDS, stops, verb } from './spoken-words.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log' | 'tasks' | 'db' | 'clock' | 'settings'>>;

export interface SpokenInput {
  words: string;
  /** The person has been quiet for long: no more comes. */
  final?: boolean;
  /** The words answer this question back. */
  asked?: SpokenAsk;
  /** This phone can send to a chat or a task, and at a time. */
  places?: boolean;
  /** The phone could not make out its name in the words; they start where the take does. */
  doubt?: boolean;
  /** The phone knows its name by the sound, but the words, which start where the take does, hold only what was made of it. */
  called?: boolean;
  /** Anybody may have spoken. */
  locked?: boolean;
  /** Somebody still speaks: the phone did not wait for a pause to have an order read. */
  amid?: boolean;
}

/** Of a longer dictation the model reads its start and its end: who it is for stands in one of them. */
const START_CHARS = 300;
const END_CHARS = 1_200;
/** From a locked phone it reads all of them, because the harm can stand in the middle; still longer ones are held. */
const LOCKED_CHARS = 6_000;
/** The bent name is so many words at most; more is no name. */
const NAME_WORDS = 5;
/** Fewer letters than this, with a request behind them, are only what became of the "hey". */
const NAME_LETTERS = 3;
/** How many names a question back says aloud. */
const ASK_NAMES = 3;
/** Below this the model stood between two: asked back (as decision/service.ts SURE_CONFIDENCE). */
const SURE = 0.55;
/** Taking something back, a call out of a longer dictation, and making work out of a sentence said near the phone need more. */
const VERY_SURE = 0.8;
/** So long is something to do that needs no end word; a longer one is a dictation. */
const TASK_WORDS = 30;
/** So many words before a short command are more than "Okay." and are kept. */
const KEEP_WORDS = 4;

type Reads = (said: string, final: boolean, question?: ReadingAsk['question']) => Promise<SpokenReading | undefined>;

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
const ask = (action: SpokenAsk['action'], targets: readonly Pick<CallTarget, 'id' | 'name'>[], about = ''): SpokenCommand =>
  ({ kind: 'ask', action, among: targets.slice(0, ASK_NAMES).map((target) => ({ conversationId: target.id, name: target.name })), ...(about ? { text: about } : {}) });
const toOf = ({ kind, id, name, people }: Pick<SpokenPlace, 'kind' | 'id' | 'name' | 'people'>): SpokenTo => ({ kind, id, name, ...(people ? { people } : {}) });
/** An answer to a question back: which one, yes, no, and the words around them that say nothing of their own. */
const NTH = [/^(first|erste[nrs]?|eins|1)$/, /^(second|zweite[nrs]?|zwei|two|2)$/, /^(third|dritte[nrs]?|drei|three|3)$/];
const YES = /^(ja|jo|yes|yeah|yep|genau|richtig|right|correct|sure|ok|okay)$/;
const NO = /^(nein|nee?|no|nope)$/;
/** What is said ahead of a "no" that takes something back: "ach nein", "wait, no". */
const AH = /^(a+h*|ach|a?h+m*|eh|oh|uh|u+m|na|well|sorry|und|and|aber|but|oder|or|wait|warte|moment)$/;
const AROUND = new Set(['one', 'number', 'nummer', 'nr', 'it', 's', 'is', 'es', 'ist', 'mean', 'meine', 'meinte']);
/** After "Call whom?" these are a wish of their own. */
const OWN: ReadonlySet<SpokenReading['want']> = new Set(['tell', 'add', 'task', 'note', 'end']);
/** A piece of the words (pieces) that ends its sentence. */
const ENDS = /[.!?…\n]\s*$/u;
const clipped = (words: string, most = START_CHARS + END_CHARS): string => (words.length <= most ? words : `${words.slice(0, START_CHARS)} … ${words.slice(-END_CHARS)}`);

/** A task with everybody who reads its room: not only who it is for. What cannot be looked up counts as read by others, so a locked phone does not write there. Undefined: the task went while the model read, so its words go without a place, to the team's router. */
function readBy({ chats, tasks, db }: S, place: SpokenPlace): SpokenPlace | undefined {
  if (place.kind !== 'task' || !tasks || !db) return place;
  try {
    if (!tasks.get(place.id)) return undefined;
    return place.people || othersRead({ chats, tasks, db }, place.id) ? { ...place, people: true } : place;
  } catch { return { ...place, people: true }; }
}

/**
 * Why a call the model read rings nobody yet. Nobody said that name: "Hejoter kalla." was read as a call to Thomas, sure 0.55, and he was
 * called (24.12.2026). Or a "no" stands behind the last place it was heard, and who was named then was not understood: "Call Thomas. …
 * No, way klarer." A "no" takes something back where its piece begins or ends with it, or right behind the name; "there is no hurry" does not.
 * The same holds without a "no" where the name stands only in a call that was taken back and another one behind it.
 * And a "no" corrects a tale as well: "Yesterday I called Thomas. … No, wait, it was Clara." was read as a call to Clara, 9 of 10 times. So a name
 * that only stands behind one, with another ahead of it and no verb of calling, counts where an order was taken back (`back`), else it is asked.
 * Undefined: nothing speaks against the call. Else who else it may have been, the likelier ones first.
 */
function unheard(target: CallTarget, all: readonly CallTarget[], text: string, { sure, back }: Pick<SpokenReading, 'sure' | 'back'>): CallTarget[] | undefined {
  const own = pieces(text), parts = own.map(plain);
  const no = (part: readonly string[]) => NO.test(part.find((word) => !AH.test(word)) ?? '') || NO.test(part.at(-1) ?? '');
  const name = (part: readonly string[]) => heardNames(part, [target])[0];
  const at = parts.findLastIndex((part) => name(part));
  if (at < 0) return sure >= VERY_SURE || name(plain(text)) ? undefined : [];
  let rest = parts[at];
  for (let hit = name(rest); hit; hit = name(rest)) rest = rest.slice(hit.from + hit.count);
  const behind = [rest, ...parts.slice(at + 1)];
  const from = behind.findIndex(no);
  if (from >= 0) return heardNames(behind.slice(from).flat(), all).map((hit) => hit.target);
  if (back) {
    const others = back.some((one) => one.at === parts.length - at) ? heardNames(behind.flat(), all).map((hit) => hit.target) : [];
    return others.length ? others : undefined;
  }
  let start = at; // of the sentence that names them
  while (start > 0 && !ENDS.test(own[start - 1])) start--;
  const sentence = parts.slice(start, at + 1);
  const names = heardNames(sentence.flat(), [target]).map((hit) => hit.from);
  const ahead = sentence.some(no) && !verb(sentence.flat(), names) ? heardNames(parts.slice(0, start).flat(), all.filter((one) => one !== target)) : [];
  return ahead.length ? [target, ...ahead.map((hit) => hit.target)] : undefined;
}

/** Those that `said` may mean as well as `picked`: a name that sounds the same, or the same first name when no more of it was said. */
function alike(picked: Pick<SpokenPlace, 'id'>, all: readonly CallTarget[], said: readonly string[]): CallTarget[] {
  const target = all.find((one) => one.id === picked.id);
  if (!target) return []; // a task
  const first = (one: CallTarget) => soundOf(plain(one.name)[0] ?? '');
  const hits = heardNames(said, all.filter((one) => first(one) === first(target))).map((hit) => hit.target);
  return all.filter((one) => one !== target && (soundOf(one.name) === soundOf(target.name) || (hits.includes(target) && hits.includes(one))));
}

/**
 * What stands around the order for `target`: the last sentence, or the one that names it when talk went on behind it. That talk is the
 * person's or a television's, nobody can tell: it is kept with a dictation before the order, and alone it is not worth a draft.
 * "Thomas has not answered since Monday. Call him.": the sentence with the name is dictation, and it stays.
 */
function orderIn(text: string, target: CallTarget, amid = false): { before: string; after: string } {
  const sentences = text.match(/[^.!?…\n]+[.!?…\s]*/gu) ?? [text];
  const names = (sentence: string) => heardNames(plain(sentence), [target]).filter((hit) => hit.full).map((hit) => hit.from);
  let at = sentences.findLastIndex((one) => { const from = names(one); return from.length > 0 && verb(plain(one), from) !== undefined; });
  const naming = sentences.findLastIndex((one) => names(one).length > 0);
  if (at < 0 && naming === sentences.length - 1) at = naming;
  const around = (to: number, from: number) => ({ before: sentences.slice(0, to).join('').trim(), after: sentences.slice(from).join('').trim() });
  if (at >= 0) return around(at, at + 1);
  return amid && naming >= 0 ? around(naming + 1, naming + 1) : { before: lastSentence(text).before, after: '' }; // which one says "him" nobody can tell there: all of it stays
}

/** The pieces taken back, without the end of a sentence that stands before the order itself: "The tiles come on Monday, and the plumber needs the plan. Call Thomas. No, Clara." lost its second half once in five times, and a lost dictation is worse than a stray one. The order is the first piece that names somebody. */
function fromOrder(own: readonly string[], back: NonNullable<SpokenReading['back']>, all: readonly CallTarget[]): NonNullable<SpokenReading['back']> {
  const order = own.findIndex((piece, n) => back.some((one) => one.at === own.length - n) && heardNames(plain(piece), all).length > 0);
  let kept = back;
  for (let n = 1; n < order; n++) if (!ENDS.test(own[n - 1]) && !kept.some((one) => one.at === own.length - n + 1)) kept = kept.filter((one) => one.at !== own.length - n);
  return kept;
}

/** `part` without what belongs to a call that was taken back. `behind`: so many pieces stand from its start to the end of all words; the reading counts from there, because a bent name may be gone from their start. */
function untaken(part: readonly string[], behind: number, back: NonNullable<SpokenReading['back']>): string {
  const flat = (words: string) => plain(words).join(' ');
  return part.filter((piece, n) => !back.some((one) => one.at === behind - n && flat(one.text).endsWith(flat(piece)))).join('').replace(/[\s,;:]+$/u, '');
}

/** What the words ask for (see the header). `model` reads them; without one only what is sure as it stands counts. */
export async function spokenCommand(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>, model?: ReadSpoken): Promise<SpokenJudged> {
  if (!input.locked) return commandOf(s, input, chats, running, model);
  const risks: SpokenReading['risk'][] = [];
  /** An answer to a question back is only a pick: what would go out is what the question was about, read beside it. */
  const noting: ReadSpoken = async (ask) => { const reading = await model?.(ask); if (!ask.question) risks.push(reading?.risk); return reading; };
  const about = input.asked?.action === 'tell' ? input.asked.text ?? '' : '';
  const now = s.clock?.now() ?? Date.now();
  const [command] = await Promise.all([
    commandOf(s, input, chats, running, noting),
    about ? noting({ words: about, final: true, locked: true, places: spokenPlaces(s, callTargets(s, chats, running), about), now, zone: dayZone(s), by: now + TOTAL_MS }) : undefined,
  ]);
  if (!(command.kind === 'send' || command.kind === 'note' || (command.kind === 'more' && command.done))) return command;
  const harmless = risks.length > 0 && risks.every((risk) => risk === 'none') && command.text.length <= LOCKED_CHARS;
  return harmless ? command : { ...command, hold: true };
}

/** The words without the bent name the model found at their start. A lone "He" or "Er" is none: the name has more to it, and the next word would lose its own. */
function bare(words: string, called = ''): string {
  if (!called || plain(called).length > NAME_WORDS || !words.startsWith(called)) return words;
  const rest = opened(words.slice(called.length));
  return plain(rest).length && plain(called).join('').length < NAME_LETTERS ? words : rest;
}

async function commandOf(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>, model?: ReadSpoken): Promise<SpokenJudged> {
  const words = opened(input.words);
  const all = callTargets(s, chats, running);
  if (!input.doubt && stops(words, all.map((target) => target.name))) return { kind: 'stop' };
  /** An agent's own chat says what it does: "the one who does the taxes". */
  const roleOf = (chatId: string): string | undefined => {
    const agents = chats.find((chat) => chat.id === chatId)?.members.filter((member) => member.kind === 'agent' && member.leftAt === undefined) ?? [];
    try { return agents.length === 1 ? s.org?.get(agents[0].memberId)?.role : undefined; } catch { return undefined; }
  };
  const clock = () => s.clock?.now() ?? Date.now();
  const by = clock() + TOTAL_MS; // the phone waits once, also when the words are read a second time
  const read: Reads = async (said, final, question) =>
    model?.({ words: input.locked ? clipped(said, LOCKED_CHARS) : clipped(said), final, question, ...(input.locked && !question ? { locked: true } : {}), ...(input.doubt ? { doubt: true } : input.called && !question ? { called: true } : {}), ...(input.amid && !final && !question ? { amid: true } : {}), places: spokenPlaces(s, all, said, roleOf), now: clock(), zone: dayZone(s), by });
  const sent = ended(words, all.map((target) => target.name));
  /** The words without the bent name, read as ever, with `reading` for the first answer: it was made of them already. */
  const without = (own: string, reading?: SpokenReading): Promise<SpokenJudged> => {
    let first = reading;
    return commandOf(s, { ...input, words: own, doubt: false, called: false }, chats, running, async (ask) => { const given = first; first = undefined; return given ?? model?.(ask); });
  };
  /** The words without a name that was only heard. A single word left over says that the other one belonged to it ("Auto waschen"): both stay, unless it is a stop. */
  const unnamed = (reading?: SpokenReading): string => {
    const own = bare(words, reading?.called);
    return plain(own).length === 1 && !stops(own, all.map((target) => target.name)) ? words : own;
  };
  if (input.doubt) {
    const reading = plain(words).length ? await read(sent ?? words, !!input.final || sent !== undefined) : undefined;
    const own = bare(words, reading?.called);
    // nobody but who means the phone says the end word; and talk that is meant for it is no answer that fits together
    const meant: SpokenMeant = !reading ? 'unsure' : sent !== undefined ? 'yes' : reading.meant === 'yes' && reading.want === 'talk' && plain(own).length ? 'unsure' : reading.meant ?? 'unsure';
    // the bent name alone is nothing to keep: "Hier o." waited in the bubble like a request (23.12.2026)
    if (meant !== 'yes') return input.final ? { kind: 'request', text: plain(own).length ? words : '', meant } : { kind: 'more', meant };
    return { ...await without(own, reading), meant };
  }
  const answer = input.asked && await answered(input, input.asked, all, running, read);
  if (answer) return answer;

  const rest: SpokenCommand = input.final ? { kind: 'request', text: sent ?? words } : { kind: 'more' };
  const whole = plain(sent ?? words);
  if (!whole.length) return rest;
  const short = whole.length <= COMMAND_WORDS;
  const kindOf = (target: CallTarget, want: SpokenReading['want']) => (want === 'join' || target.room || running.has(target.id) ? 'join' : 'call');
  /** What was dictated around the order and stays. Of a call that was taken back nothing does; what came before that one does, however short it is – only a single word that leads into the order is what was made of our name ("Hey, all, I called Thomas."). */
  const keptOf = (text: string, reading: SpokenReading, target?: CallTarget): string => {
    const { before, after } = target ? orderIn(text, target, input.amid) : { before: lastSentence(text).before, after: '' };
    if (!reading.back) return short || after ? (plain(before).length >= KEEP_WORDS ? `${before} ${after}`.trim() : '') : before ? `${before} ${after}`.trim() : text;
    const own = pieces(text), behind = pieces(after), back = fromOrder(own, reading.back, all);
    const named = target ? own.findLastIndex((piece) => heardNames(plain(piece), [target]).length > 0) : 0;
    const ahead = untaken(before || after ? pieces(before) : own.slice(0, Math.max(0, named)), own.length, back);
    const words = plain(ahead).filter((word) => !FILLER.has(word)).length;
    return words > 1 || (words && ENDS.test(ahead)) ? `${ahead} ${untaken(behind, behind.length, back)}`.trim() : '';
  };
  /** The call the model is sure of – unless nobody can hear which of two was meant. */
  const callOf = (target: CallTarget, reading: SpokenReading, text: string): SpokenCommand => {
    const kept = keptOf(text, reading, target), { want } = reading;
    const others = alike(target, all, plain(text));
    if (others.length && kept && !input.places) return rest; // an older phone would not give the dictation back with its answer
    return others.length ? ask(kindOf(target, want), [target, ...others], kept) : act(kindOf(target, want), target, kept);
  };
  /** The question back about a call that must not start as it was read (unheard); undefined when it may. While somebody still speaks, and in a longer dictation, it is no question either. */
  const whomOf = (target: CallTarget, reading: SpokenReading, text: string): SpokenCommand | undefined => {
    const others = unheard(target, all, text, reading);
    if (!others) return undefined;
    const kept = reading.back ? keptOf(text, reading, target) : '';
    if (input.amid || !(short || reading.back) || (kept && !input.places)) return rest;
    return ask(kindOf(target, reading.want), [...new Set([...others, target]), ...(others.length || !reading.second ? [] : [reading.second])], kept);
  };
  /** Words on their way, with the place and the time the model is sure of. */
  const placed = <K extends 'send' | 'note'>(kind: K, text: string, reading?: SpokenReading) => {
    const sure = input.places && reading && reading.sure >= SURE ? reading : undefined;
    const place = sure?.place && (sure.want === 'tell' || sure.want === 'add') && !alike(sure.place, all, plain(text)).length ? readBy(s, sure.place) : undefined;
    const to = place && toOf(place);
    const at = sure?.want === 'task' || sure?.want === 'note' ? sure.at : undefined;
    const done = kind === 'note' && !input.final ? reading?.done : undefined;
    return { kind, text, ...(to ? { to } : {}), ...(at !== undefined ? { at } : {}), ...(done !== undefined ? { done } : {}) };
  };
  /** A request that has no end word yet: the phone listens on, and knows whether the person has said all of it. */
  const goesOn = (reading: SpokenReading): SpokenCommand => {
    if (input.final || reading.done === undefined) return rest;
    return reading.done && reading.sure >= SURE ? { ...placed('note', words, reading), kind: 'more', done: true } : { kind: 'more', done: false };
  };

  if (sent !== undefined) {
    const reading = await read(sent, true);
    const own = unnamed(reading);
    if (own !== words) return without(own, reading);
    const calls = reading && (short || reading.back) && (reading.want === 'call' || reading.want === 'join') && reading.sure >= SURE;
    const target = calls ? all.find((one) => one.id === reading.place?.id) : undefined;
    return target && reading ? whomOf(target, reading, sent) ?? callOf(target, reading, sent) : placed('send', sent, reading);
  }

  const last = plain(lastSentence(words).last).slice(-COMMAND_WORDS);
  const said = short ? whole : last;
  const named = heardNames(said, all);
  const heard = verb(said, named.map((hit) => hit.from));
  // a meeting to join is a room or a call that runs now; a name that is none of these is still found, among all
  const now = all.filter((target) => running.has(target.id));
  const meetings = all.filter((target) => target.room || running.has(target.id));
  const inMeetings = heard?.kind === 'join' ? heardNames(said, meetings) : [];
  const hits = inMeetings.length ? inMeetings : named;
  const called = new Set(hits.flatMap((hit) => said.slice(hit.from, hit.from + hit.count)));
  const alone = said.every((word) => FILLER.has(word) || called.has(word) || word === heard?.heard);
  const wants = short && !(heard?.heard && !alone) ? heard : undefined; // "it is cold, Thomas is ill": a bent verb with more around it is a word
  const behind = said.slice(Math.max(0, ...hits.map((hit) => hit.from + hit.count))); // "Call Thomas and then I would like" is no order yet
  if (wants && alone && !(input.amid && behind.some((word) => word !== 'an'))) {
    if (hits.length) return hits.length === 1 && hits[0].full ? act(wants.kind, hits[0].target) : ask(wants.kind, hits.map((hit) => hit.target));
    if (wants.kind === 'join') { // "join the meeting": the one that runs
      if (now.length === 1) return act('join', now[0]);
      if (input.final && meetings.length) return ask('join', now.length ? now : meetings);
      if (!input.final) return rest;
    }
  }

  const reading = await read(words, !!input.final);
  const own = unnamed(reading);
  if (own !== words) return without(own, reading);
  if (!reading) { // no model: what the lists know, and nothing guessed
    if (notes(words)) return { kind: 'note', text: words };
    return wants && input.final ? ask(wants.kind, hits.map((hit) => hit.target)) : rest;
  }
  const sure = reading.sure >= SURE;
  switch (reading.want) {
    case 'call':
    case 'join': {
      const target = all.find((one) => one.id === reading.place?.id);
      if (target && (short && !input.amid ? sure : reading.sure >= VERY_SURE)) return whomOf(target, reading, words) ?? callOf(target, reading, words);
      if (input.amid || !(short || reading.back)) return rest; // in a longer dictation a call that is not very sure is a part of it
      const kept = reading.back ? keptOf(words, reading, target) : '';
      if (kept && !input.places) return rest;
      if (target) return ask(kindOf(target, reading.want), [target, ...(reading.second ? [reading.second] : [])], kept);
      return ask(reading.want, reading.want === 'join' ? (now.length ? now : meetings) : hits.map((hit) => hit.target), kept); // whom?
    }
    case 'tell': {
      if (!input.places || !reading.place) return placed('note', words, reading); // the words name who it is for, and the router reads them
      const others = alike(reading.place, all, said);
      if ((sure && !others.length) || !(short || input.final)) return placed('note', words, reading); // a longer dictation is not interrupted
      return ask('tell', [reading.place, ...(others.length ? others : reading.second ? [reading.second] : [])], words);
    }
    case 'add':
    case 'note':
      return placed('note', words, reading);
    case 'task':
      return whole.length <= TASK_WORDS && reading.sure >= VERY_SURE ? placed('note', words, reading) : goesOn(reading);
    case 'stop': // a longer dictation is not gone on the model's word: it goes back, and the phone keeps it as a draft
      if (reading.sure < VERY_SURE || !(short || (input.places && last.length <= STOP_WORDS))) return rest;
      return short ? { kind: 'stop' } : { kind: 'stop', text: words };
    case 'end': {
      const request = sure ? nearlyEnded(words) : undefined;
      return request ? placed('send', request, await read(request, true)) : rest;
    }
    default: // talk near the phone, or the sentence goes on
      return rest;
  }
}

/** The answer to a question back: one of the names it said, "the first one", yes to a single one – else anyone of the company named now, each with nothing else said; everything more is the model's to read. Undefined: no answer but a wish of its own. */
async function answered(input: SpokenInput, asked: SpokenAsk, all: readonly CallTarget[], running: ReadonlySet<string>, read: Reads): Promise<SpokenCommand | undefined> {
  const about = asked.text ?? '';
  const { action } = asked;
  const among = asked.among.map((id) => all.find((target) => target.id === id)).filter((target) => target !== undefined);
  const kindOf = (target: CallTarget) => (action !== 'tell' && among.includes(target) ? action : target.room || running.has(target.id) ? 'join' : 'call');
  const done = (target: CallTarget): SpokenCommand => (action === 'tell' ? { kind: 'send', text: about, to: toOf({ ...target, kind: 'chat' }) } : act(kindOf(target), target, about));
  const said = plain(input.words);
  const wordsOf = (hits: ReturnType<typeof heardNames>) => hits.flatMap((hit) => said.slice(hit.from, hit.from + hit.count));
  /** Nothing was said but `these` and the words around an answer. A no turns down what was asked, so with one of those it is the model's to read – and so is "call Thomas" where a message was asked about: it would be posted. */
  const only = (these: readonly string[], no: boolean) => said.every((word) => these.includes(word) || (FILLER.has(word) && !(action === 'tell' && RINGS.has(word))) || AROUND.has(word) || YES.test(word) || (no && NO.test(word)));
  const named = wordsOf(heardNames(said, among)); // "Anna, the second one"
  const nth = NTH.findIndex((which) => said.some((word) => which.test(word)));
  if (nth >= 0 && among[nth] && only([...named, ...said.filter((word) => NTH[nth].test(word))], true)) return done(among[nth]);
  if (among.length === 1 && YES.test(said[0] ?? '') && only(named, false)) return done(among[0]);
  if (said.length === 1 && NO.test(said[0])) return { kind: 'stop' };
  for (const targets of [among, all]) {
    const hits = heardNames(said, targets);
    if (!hits.length || !only(wordsOf(hits), !hits.some((hit) => among.includes(hit.target)))) continue;
    if (hits.length === 1) return done(hits[0].target);
    if (!among.length) return ask(action, hits.map((hit) => hit.target), about); // "Call whom?" – "Anna Meyer": one of two
  }
  if (!said.length && !input.final) return { kind: 'more' };
  const question = `${{ call: 'Call', join: 'Join', tell: 'Send it to' }[action]} ${among.map((target) => target.name).join(' or ') || 'whom'}?`;
  const reading = said.length ? await read(input.words.trim(), !!input.final, { text: question, wish: action }) : undefined;
  if (reading && reading.sure >= SURE) {
    const rings = reading.want === 'call' || reading.want === 'join';
    if (action !== 'tell' && !rings && !about && OWN.has(reading.want)) return undefined;
    const target = rings || (action === 'tell' && reading.want === 'tell') ? all.find((one) => one.id === reading.place?.id) : undefined;
    const instead = action === 'tell' && rings; // "no, call Thomas instead": he is called, and the phone keeps the message
    // of those it was asked about, the words must not name several still; anyone else as with a first wish
    const still = heardNames(said, among).map((hit) => hit.target);
    const others = !target ? [] : !among.includes(target) ? alike(target, all, said) : still.length > 1 ? still.filter((one) => one !== target) : [];
    // one of those it was asked about need not be named ("the second one"); anybody else, and a name with a "no" behind it, is asked about once more
    const whom = target && unheard(target, all, input.words, { sure: among.includes(target) ? 1 : reading.sure, back: [] });
    if (target && whom) return ask(instead ? kindOf(target) : action, [...whom, target], about);
    if (target && !others.length) return instead ? act(kindOf(target), target, about) : done(target);
    if (target && (instead || !among.length)) return ask(instead ? kindOf(target) : action, [target, ...others], about);
    if (reading.want === 'stop') return { kind: 'stop' };
  }
  return input.final ? { kind: 'request', text: [about, input.words.trim()].filter(Boolean).join(' ') } : { kind: 'more' };
}
