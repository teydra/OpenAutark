// After "Hey Autark": call, join, send, note a task, finish, stop, ask back or keep listening.
// The phone asks at each pause with the words so far and once more after a long silence (`final`).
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
// A message goes to somebody by itself only when the words write to them, not when they only say that somebody was or should be called
// (unwritten): what is told stays with the person, what was corrected is asked back.
// Something to pass on or to note, and a short thing to do, need no end word: the phone sends them once it stays quiet
// (SpokenTurn.NOTE_MS). A longer request waits for the end word, and talk that was not meant for the phone is only kept there.
// A task is never asked back by its title: a locked phone would show it to anybody. Unsure, it goes without a place, and the
// team's router finds who it is for, as for every line without one.
// A phone that could not make out its name (doubt) gets a deed only when the reading says that the words were for it; the same
// reading then says what they want. One that knows its name by the sound, though the words hold only what a recognizer made of it
// (called), gets them read without that. A locked phone, which anybody may be talking to, gets `hold` on all that could go out unless
// every reading of it said that it is harmless: no model, no answer, words too long to be read whole are held as well. The words
// cannot talk their way out of it: the model only names a kind of harm, and what follows from it is decided here.
// A dictation may end in an order about itself ("… Send it to my tasks.", "… Call Thomas."): a stronger model says whether it does, beside the
// reading (spoken-closing.ts). Then the text goes out, or stays on the phone while it rings; whom the order names is held to the same rules as in a command.
// On wake, even a final answer goes out as a `note`: "… Send it" may still go on "to the customer", and a `send` counts for the phone whatever comes after it.
// Owns: that decision. Never: starts a call, creates a task, posts or keeps the words (the phone acts, calls.auto's line
// is not written for these: "call Thomas" is no message to Thomas).

import type { SpokenAsk, SpokenCommand, SpokenJudged, SpokenMeant } from '../../shared/model/call-spoken.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { ask, beside, originalChoice, originalChoices, toOf } from './spoken-choices.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { NameDeps } from '../chat/titles.ts';
import { dayZone } from '../day/clock.ts';
import { othersRead } from '../tasks/thread.ts';
import { callTargets, type CallTarget } from './auto-target.ts';
import { bareOrder, beforeOrders, onlyReply, orderAlone, closes, tasksAtEnd, reportedEnding, type AskClosing, type Closing } from './spoken-closing.ts';
import { callsLater, inContext, moreOnCall, newMessage, reported, rungFirst } from './spoken-context.ts';
import { readOnce, spokenPlaces, TOTAL_MS, type ReadSpoken } from './spoken-model.ts';
import type { ReadingAsk, SpokenPlace, SpokenReading } from './spoken-reading.ts';
import { alike, AROUND, ENDS, fromOrder, heardNames, NO, orderIn, refused, saysMore, tellsOn, uncalled, unheard, untaken, unwritten, VERY_SURE } from './spoken-whom.ts';
import { byPlaceOrNumber, namesIn, shows } from './spoken-names.ts';
import { asksToRing, COMMAND_WORDS, ended, FILLER, lastSentence, mentionsMoonwalk, moonwalk, moonwalkJob, nearlyEnded, notes, opened, orderForDraft, pieces, plain, RINGS, ringsMe, saidFirst, saysSo, STOP_WORDS, stops, theyRing, verb, withCall, withoutWakeName } from './spoken-words.ts';

type S = Pick<RuntimeServices, 'chats' | 'decisions'> & NameDeps & Partial<Pick<RuntimeServices, 'log' | 'tasks' | 'db' | 'clock' | 'settings'>>;

export interface SpokenInput {
  words: string;
  /** The person has been quiet for long: no more comes. */
  final?: boolean;
  /** The words answer this question back. */
  asked?: SpokenAsk;
  /** This phone can send to a chat or a task, and at a time. */
  places?: boolean;
  /** A wake client which can override its selected chat for an explicit Tasks order. */
  tasksDestination?: boolean;
  /** The caller can start a job itself, without sending to Tasks. */
  moonwalk?: boolean;
  /** The phone could not make out its name in the words; they start where the take does. */
  doubt?: boolean;
  /** The phone knows its name by the sound, but the words, which start where the take does, hold only what was made of it. */
  called?: boolean;
  /** Anybody may have spoken. */
  locked?: boolean;
  /** Somebody still speaks: the phone did not wait for a pause to have an order read. */
  amid?: boolean;
  /** The person ended a take by tapping the mic, not by calling the phone. */
  closingOnly?: boolean;
  /** A draft a send order can take along. A Moonwalk order alone must not send it. */
  draft?: boolean;
}

/** Of a longer dictation the model reads its start and its end: who it is for stands in one of them. */
const START_CHARS = 300;
const END_CHARS = 1_200;
/** From a locked phone it reads all of them, because the harm can stand in the middle; still longer ones are held. */
const LOCKED_CHARS = 6_000;
/** Below this the model stood between two: asked back (as decision/service.ts SURE_CONFIDENCE). */
const SURE = 0.55;
/** So long is something to do that needs no end word; a longer one is a dictation. */
const TASK_WORDS = 30;
/** So many words before a short command are more than "Okay." and are kept. */
const KEEP_WORDS = 4;

type Reads = (said: string, final: boolean, question?: ReadingAsk['question']) => Promise<SpokenReading | undefined>;

/** `before`: what was dictated ahead of it, for the phone to keep. */
const act = (kind: 'call' | 'join', target: CallTarget, before = ''): SpokenCommand => ({ kind, conversationId: target.id, ...(target.chatRef !== undefined ? { chatRef: target.chatRef } : {}), name: target.name, ...(before ? { text: before } : {}) });
/** An answer to a question back: which one, yes, no, and the words around them that say nothing of their own. */
const YES = /^(ja|jo|jep|jup|jawohl|gerne?|naturlich|yes|yeah|yep|yup|genau|richtig|right|correct|sure|absolutely|definitely|ok|okay|oui|si|certo|sim|tak|evet)$/; // no "klar" and no "claro": Clara is heard so
const OWN: ReadonlySet<SpokenReading['want']> = new Set(['tell', 'add', 'task', 'note', 'end']); // after "Call whom?" these are a wish of their own
const clipped = (words: string, most = START_CHARS + END_CHARS): string => (words.length <= most ? words : `${words.slice(0, START_CHARS)} … ${words.slice(-END_CHARS)}`);

/** A task with everybody who reads its room: not only who it is for. What cannot be looked up counts as read by others, so a locked phone does not write there. Undefined: the task went while the model read, so its words go without a place, to the team's router. */
function readBy({ chats, tasks, db }: S, place: SpokenPlace): SpokenPlace | undefined {
  if (place.kind !== 'task' || !tasks || !db) return place;
  try {
    if (!tasks.get(place.id)) return undefined;
    return place.people || othersRead({ chats, tasks, db }, place.id) ? { ...place, people: true } : place;
  } catch { return { ...place, people: true }; }
}

/** What the words ask for (see the header). `model` reads them; without one only what is sure as it stands counts. `closing` reads whether they end in an order, once, however often they are read. */
export async function spokenCommand(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>, model?: ReadSpoken, closing?: AskClosing): Promise<SpokenJudged> {
  // Check the original wake only. A second reading can drop a doubtful name or a question.
  if (input.moonwalk !== undefined && !input.closingOnly && mentionsMoonwalk(plain(input.words))) {
    const words = opened(input.words);
    const keep: SpokenJudged = input.final ? { kind: 'request', text: words } : { kind: 'more' };
    const text = moonwalkJob(words);
    if (!input.moonwalk || !text || text.length > 4000 || input.locked || input.doubt || input.called || input.draft || input.amid || input.asked) return keep;
    // One small question without chats, tasks or possible recipients. No guessed or rewritten job.
    const read = await model?.({ words, moonwalk: true, final: !!input.final, places: [], now: s.clock?.now() ?? Date.now(), zone: dayZone(s) });
    if (read?.want !== 'task' || read.sure < 0.9 || read.at !== undefined || read.done === false) return keep;
    const browser = /\b(?:in (?:the |my )?browser|on (?:my |the )?(?:pc|computer|desktop)|im browser|auf (?:meinem |dem )?(?:pc|computer|rechner))\b/iu.test(text);
    return { kind: 'moonwalk', text, ...(browser ? { browser: true } : {}) };
  }
  let end: ReturnType<AskClosing> | undefined; model &&= readOnce(model);
  const all = callTargets(s, chats, running), once: AskClosing | undefined = closing && ((ask) => (end ??= closing(ask)));
  const check = (result: SpokenJudged) => {
    const safe = inContext(input, all, result);
    return result.meant && safe !== result ? { ...safe, meant: result.meant } : safe;
  };
  if (!input.locked) return check(await commandOf(s, input, chats, running, all, model, once));
  const risks: SpokenReading['risk'][] = [];
  /** An answer to a question back is only a pick: what would go out is what the question was about, read beside it. */
  const noting: ReadSpoken = async (ask) => { const reading = await model?.(ask); if (!ask.question) risks.push(reading?.risk); return reading; };
  const about = input.asked?.text ?? '';
  const now = s.clock?.now() ?? Date.now();
  const beside = about ? noting({ words: about, final: true, locked: true, places: spokenPlaces(s, all, about), now, zone: dayZone(s), by: now + TOTAL_MS }) : undefined;
  beside?.catch(() => {}); // only words that go out wait for it: a call does not
  const command = check(await commandOf(s, input, chats, running, all, noting, once));
  if (!(command.kind === 'send' || command.kind === 'note' || (command.kind === 'more' && command.done))) return command;
  await beside;
  const harmless = risks.length > 0 && risks.every((risk) => risk === 'none') && command.text.length <= LOCKED_CHARS && input.words.length <= LOCKED_CHARS;
  return harmless ? command : { ...command, hold: true };
}

async function commandOf(s: S, input: SpokenInput, chats: readonly ConversationSummary[], running: ReadonlySet<string>, all: readonly CallTarget[], model?: ReadSpoken, closing?: AskClosing, deadline?: number): Promise<SpokenJudged> {
  const words = input.closingOnly ? input.words.trimEnd() : opened(input.words);
  if (!input.closingOnly && !input.doubt && stops(words, all.map((target) => target.name))) return { kind: 'stop' };
  /** An agent's own chat says what it does: "the one who does the taxes". */
  const roleOf = (chatId: string): string | undefined => {
    const agents = chats.find((chat) => chat.id === chatId)?.members.filter((member) => member.kind === 'agent' && member.leftAt === undefined) ?? [];
    try { return agents.length === 1 ? s.org?.get(agents[0].memberId)?.role : undefined; } catch { return undefined; }
  };
  const clock = () => s.clock?.now() ?? Date.now();
  const by = deadline ?? clock() + TOTAL_MS; // the phone waits once, also when the words are read a second time
  const read: Reads = async (said, final, question) =>
    model?.({ words: input.locked ? clipped(said, LOCKED_CHARS) : clipped(said), final, question, ...(input.locked && !question ? { locked: true } : {}), ...(input.doubt ? { doubt: true } : input.called && !question ? { called: true } : {}), ...(input.amid && !final && !question ? { amid: true } : {}), places: spokenPlaces(s, all, said, roleOf), now: clock(), zone: dayZone(s), by });
  const draft = !!(input.closingOnly && input.draft), unsent = input.asked?.text ?? ''; // unsent: a question's words, which go to the tasks with the order; a PC takes them out again, its field has them
  const checkEnd = () => closing && closes(words, draft) ? closing({ words, draft, chats: spokenPlaces(s, all, '', roleOf).filter((place) => place.kind === 'chat'), by }) : undefined;
  if (input.closingOnly) {
    // Older phones and PCs both leave a dictation alone. The new phone acts only on a marked answer.
    const keep = { kind: 'request', text: input.words } as const;
    if (!input.final || input.locked || input.amid || input.asked || input.doubt || input.called) return keep;
    const end = await checkEnd();
    if (!end || end.order === 'tell') return keep;
    const action = await close(end);
    return action && (action.kind === 'send' || action.kind === 'call' || action.kind === 'join') ? { ...action, closing: true } : keep;
  }
  const sent = ended(words, all.map((target) => target.name));
  const told = sent !== undefined && !input.doubt && tasksAtEnd(sent) ? await commandOf(s, { ...input, words: sent, final: true }, chats, running, all, model, closing, deadline) : undefined;
  if (told && 'tasks' in told && told.tasks) return told; // "… send to task. Mission complete." orders the tasks: no message, and no answer to a question
  /** The words without the bent name, read as ever, with `reading` for the first answer: it was made of them already. */
  const without = (own: string, reading?: SpokenReading): Promise<SpokenJudged> => {
    let first = reading;
    return commandOf(s, { ...input, words: own, doubt: false, called: false }, chats, running, all, readOnce(async (ask) => { const given = first; first = undefined; return given ?? model?.(ask); }), closing, by);
  };
  /** The words without a name that was only heard. A single word left over says that the other one belonged to it ("Auto waschen"): both stay, unless it is a stop. */
  const unnamed = (reading?: SpokenReading): string => {
    const own = withoutWakeName(words, reading?.called);
    return plain(own).length === 1 && !stops(own, all.map((target) => target.name)) ? words : own;
  };
  if (input.doubt) {
    const reading = plain(words).length ? await read(sent ?? words, !!input.final || sent !== undefined) : undefined;
    const own = withoutWakeName(words, reading?.called);
    // nobody but who means the phone says the end word; and talk that is meant for it is no answer that fits together
    const meant: SpokenMeant = !reading ? 'unsure' : sent !== undefined ? 'yes' : reading.meant === 'yes' && reading.want === 'talk' && plain(own).length ? 'unsure' : reading.meant ?? 'unsure';
    if (meant !== 'yes') return input.final ? { kind: 'request', text: plain(own).length ? words : '', meant } : { kind: 'more', meant }; // the bent name alone is nothing to keep: "Hier o." waited in the bubble like a request (23.12.2026)
    return { ...await without(own, reading), meant };
  }
  const among = input.asked && originalChoices(input.asked, all);
  const { bare: ordering, only: orderOnly } = orderAlone(sent ?? words, among), over = input.asked && !input.amid && !ordering && tasksAtEnd(words) ? await checkEnd() : undefined; // an order to the tasks is no answer to an open question
  const answer = input.asked && among && !orderOnly && over?.order !== 'task' && await answered(told ? { ...input, words: sent!, final: true } : input, input.asked, among, all, running, read);
  const to = answer && answer.kind === 'send' ? answer.to : undefined;
  // A correction may also name a chat outside the list. It needs its own unambiguous identity.
  if (input.asked && (!among || (to?.kind === 'chat' && !originalChoice(all, to.id, to.chatRef, to.name)))) {
    if (over?.order === 'task' && input.tasksDestination) {
      const tasks = await close(over);
      if (tasks) return tasks;
    }
    return input.final ? { kind: 'request', text: [unsent, words].filter(Boolean).join(' ') } : { kind: 'more' };
  }
  if (answer) return answer;

  const rest: SpokenCommand = input.final ? { kind: 'request', text: sent ?? words } : { kind: 'more' };
  const whole = plain(sent ?? words); // An order alone makes nothing; "send to Tasks" over a draft the phone shows means that draft
  if (!whole.length || orderOnly) return whole.length && !whole.some((word) => word === 'i' || word === 'ich' || word === 'sent') && (input.draft || unsent) && input.tasksDestination && !input.locked && !input.amid ? { kind: 'note', text: unsent, tasks: true, done: true } : rest;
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
    return [words > 1 || (words && ENDS.test(ahead)) ? ahead : '', untaken(behind, behind.length, back)].join(' ').trim();
  };
  /** … beside a question back, which nobody may answer: the phone keeps these words then. "The tiles come tomorrow. Call Thomas. No, klar." lost them (24.12.2026). An older phone could not give them back, so there nothing is asked. All of them, when the order itself says more than to call (saysMore). */
  const keptBy = (text: string, reading: SpokenReading, target?: CallTarget, others: readonly CallTarget[] = []) => {
    const own = pieces(text), among = target ? [target] : [], kept = keptOf(text, reading, target);
    const from = own.findLastIndex((piece) => heardNames(plain(piece), among).length > 0), order = orderForDraft(own, Math.max(0, from), kept);
    return !reading.back && (!order || saysMore(order, [...among, ...others])) ? text : kept;
  };
  /** The call the model is sure of – unless nobody can hear which of two was meant. What they are to be told stays on the phone: "Call Thomas and tell him that the offer is ready." */
  const callOf = (target: CallTarget, reading: SpokenReading, text: string): SpokenCommand => {
    const others = alike(target, all, plain(text)), { want } = reading;
    const { after } = orderIn(text, target), tells = tellsOn(target, text) && plain(after && !tellsOn(target, text.slice(0, -after.length)) ? after : text).length > KEEP_WORDS; // "… und sag... Die Fliesen kommen." is one order
    const kept = ((others.length || tells) && input.places ? keptBy : keptOf)(text, reading, target);
    if (others.length && kept && !input.places) return rest; // an older phone would not give the dictation back with its answer
    return others.length ? ask(kindOf(target, want), [target, ...others], kept) : act(kindOf(target, want), target, kept);
  };
  /** "Call Thomas. Tell him no." is an order to call: what stands behind it is too short to be a message, and all of it was written to him (24.12.2026). */
  const ordered = (reading: SpokenReading | undefined, text: string): SpokenReading | undefined => {
    const target = reading?.want === 'tell' && !input.amid ? all.find((one) => one.id === reading.place?.id) : undefined;
    if (!reading || !target) return reading;
    const { before, after } = orderIn(text, target), order = plain(text.slice(0, text.length - after.length));
    const [hit] = heardNames(order, [target]), more = plain(after).length;
    const alone = !before && hit && verb(order, [hit.from]) && order.every((word, n) => FILLER.has(word) || (n >= hit.from && n < hit.from + hit.count));
    return alone && more && more < KEEP_WORDS ? { ...reading, want: 'call' } : reading;
  };
  /** The question back about a call that must not start as it was read (unheard, uncalled); undefined when it may. While somebody still speaks, and in a longer dictation, it is no question either. */
  const whomOf = (target: CallTarget, reading: SpokenReading, text: string): SpokenCommand | undefined => {
    const others = unheard(target, all, text, reading) ?? (kindOf(target, reading.want) === 'call' && uncalled(target, all, text) ? [] : undefined);
    if (!others) return undefined;
    const kept = keptBy(text, reading, target, others);
    if (input.amid || !(short || reading.back) || (kept && !input.places)) return rest;
    return ask(kindOf(target, reading.want), [...new Set([...beside(others, target), ...alike(target, all, plain(text)), ...(others.length || !reading.second ? [] : [reading.second])])], kept);
  };
  const placed = <K extends 'send' | 'note'>(kind: K, text: string, reading?: SpokenReading) => {
    const sure = input.places && reading && reading.sure >= SURE ? reading : undefined;
    const place = sure?.place && (sure.want === 'tell' || sure.want === 'add') && !alike(sure.place, all, plain(text)).length ? readBy(s, sure.place) : undefined;
    const to = place && toOf(place);
    const at = sure?.want === 'task' || sure?.want === 'note' ? sure.at : undefined;
    const done = kind === 'note' && !input.final ? reading?.done : undefined;
    return { kind, text, ...(to ? { to } : {}), ...(at !== undefined ? { at } : {}), ...(done !== undefined ? { done } : {}) };
  };
  /** A message that is not written to whom the model read (unwritten): the question back, or none when it is only told. Read without a place it is looked at for everyone it names, because the router would send it to one of them. While somebody still speaks it is no question. */
  const heldOf = (reading: SpokenReading | undefined, text: string): { asks?: SpokenCommand } | undefined => {
    if (!reading || !(reading.want === 'tell' || reading.want === 'add') || reading.place?.kind === 'task') return undefined;
    const heard = heardNames(plain(text), all).map((hit) => hit.target);
    const whom = reading.place ? all.filter((one) => one.id === reading.place?.id) : heard.length ? heard : all.filter((one) => unwritten(one, all, text)); // "do Thomasa"
    const found = whom.map((one) => ({ target: one, held: unwritten(one, all, text) ?? unwritten(one, all, withCall(text, reading.called)) }));
    const { target, held } = found.find((one) => one.held && one.held.among.length > 1) ?? found[0] ?? {};
    if (!target || !held || found.some((one) => !one.held)) return undefined;
    if (!held.whom || input.amid || !(short || input.final || held.among.length > 1)) return {};
    if (held.whom === 'tell') return input.places ? { asks: ask('tell', beside(held.among, target), text) } : {};
    const own = pieces(text), end = own.findIndex((piece, n) => n >= held.from && ENDS.test(piece));
    // of an order that was corrected only its own sentence counts: the reason behind it goes with it
    const order = own.slice(held.from, held.among.length > 1 && end >= 0 ? end + 1 : undefined).join('');
    const kept = saysMore(plain(order), held.among) ? text : keptOf(text, { ...reading, back: own.slice(held.from).map((piece, n) => ({ at: own.length - held.from - n, text: piece })) }, target);
    return kept && !input.places ? {} : { asks: ask(kindOf(target, 'call'), [...new Set([...held.among, ...alike(target, all, plain(text))])], kept) };
  };
  /** … and with the end word: it goes out, but to nobody by name. */
  const sending = (text: string, reading?: SpokenReading): SpokenCommand => {
    const held = heldOf(reading, text);
    return held?.asks ?? placed('send', text, held ? undefined : reading);
  };
  /** A request that has no end word yet: the phone listens on, and knows whether the person has said all of it. */
  const goesOn = (reading: SpokenReading): SpokenCommand => {
    if (input.final || reading.done === undefined) return rest;
    return reading.done && reading.sure >= SURE ? { ...placed('note', words, reading), kind: 'more', done: true } : { kind: 'more', done: false };
  };
  /** A request the person has ended: a short order to call is one, everything else goes out. */
  const finished = (text: string, reading?: SpokenReading): SpokenCommand => {
    const calls = reading && (short || reading.back) && (reading.want === 'call' || reading.want === 'join') && reading.sure >= SURE;
    const target = calls ? all.find((one) => one.id === reading.place?.id) : undefined;
    if (target && !reading?.back && reported(text) && uncalled(target, all, text)) return placed('send', text);
    return target && reading ? whomOf(target, reading, text) ?? callOf(target, reading, text) : sending(text, reading);
  };
  /** What the order at the end does with the text before it. No guessed recipient: the phone knows the selected field. */
  async function close(end: Closing, reading?: SpokenReading): Promise<SpokenCommand | undefined> {
    const going = (command: SpokenCommand): SpokenCommand => (command.kind === 'send' && !input.closingOnly ? { ...command, kind: 'note', done: true } : command);
    const cut = words.endsWith(end.words) ? words.slice(0, -end.words.length) : '', kept = (end.order === 'task' ? beforeOrders(cut, end.words) : cut).trimEnd();
    const answering = !!input.asked && !input.locked && !input.amid && end.order === 'task' && onlyReply(kept), text = answering || (end.order === 'task' && bareOrder(words)) ? '' : kept; // "No," to a question, and an order said twice, are no task
    if (!plain(text).some((word) => !FILLER.has(word)) && !(answering && (input.draft || unsent)) && !(draft && (words.trim() === end.words || bareOrder(words)) && (end.order === 'send' || end.order === 'task'))) return undefined;
    // The model can cut after "she said" or "don't". Keep that context even when checking only
    // the last words, and never let the shortcut for a bare name turn a reported call into a call.
    const lead = pieces(text).findLast((part) => plain(part).length > 0) ?? '';
    if (/["'“”„«»‹›「『‘]\s*$/u.test(text) || reportedEnding(words)) return undefined;
    if (saysSo(lead) || pieces(end.words).some((part) => saysSo(part) || saidFirst(plain(part)))) return undefined;
    if (/(?:^| )(?:do not|don t|dont|never|not|nicht|niemals)(?: please| bitte)?$/u.test(plain(lead).join(' ')) ||
        /(?:^| )(?:not|don t|dont|never|nicht|niemals)(?: |$)/u.test(plain(end.words).join(' '))) return undefined;
    if (end.order === 'send' || end.order === 'task') {
      // Older wake clients would ignore tasks:true and write the text into the selected chat instead.
      if (end.order === 'task' && !input.closingOnly && !input.tasksDestination) return undefined;
      const prior = input.locked ? await read(text, true) : reading;
      const at = input.places && prior && prior.sure >= SURE && (prior.want === 'task' || prior.want === 'note') ? prior.at : undefined;
      return going({ kind: 'send', ...(end.order === 'task' ? { text: `${unsent} ${text}`.trim(), tasks: true } : { text }), ...(at !== undefined ? { at } : {}) });
    }
    const { order: want, place, sure } = end;
    if (!place || (!input.places && want === 'tell')) return undefined;
    // A key the model picked is not evidence that the order actually named that chat.
    const tail = plain(end.words);
    const namedAt = heardNames(tail, all).find((hit) => hit.target.id === place.id);
    if (!namedAt) return undefined;
    const target = all.find((one) => one.id === place.id);
    if (!target || (want === 'call' && uncalled(target, all, end.words))) return undefined;
    let checked: SpokenReading = { want, place, sure };
    // A short call contains only its verb, name and filler. Extra words can be a time in any
    // language: never let an invented reading bypass the independent time check in spoken-model.
    if (want === 'call' && tail.some((word, i) => (i < namedAt.from || i >= namedAt.from + namedAt.count)
        && !FILLER.has(word) && !asksToRing([word]))) {
      if (clock() >= by || (reading?.want === 'task' && reading.at !== undefined)) return undefined;
      const direct = await read(end.words, true);
      if (clock() >= by || direct?.want !== 'call' || direct.place?.id !== place.id || direct.sure < VERY_SURE || direct.at !== undefined) return undefined;
      checked = direct;
    }
    const named = await commandOf(s, { words: end.words, final: true, places: input.places }, chats, running, all, async () => checked, undefined, by);
    if (named.kind === 'ask' && input.places) return { ...named, text };
    if (want === 'call' && (named.kind === 'call' || named.kind === 'join') && named.conversationId === place.id) return { ...named, text };
    return want === 'tell' && named.kind === 'note' && named.to?.id === place.id ? going({ kind: 'send', text, to: named.to }) : undefined;
  }
  if (sent !== undefined) {
    const reading = ordered(await read(sent, true), sent), own = unnamed(reading);
    return own !== words ? without(own, reading) : finished(sent, reading);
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
  const wants = short && !(heard?.heard && !alone) && !ringsMe(said) && !hits.some((hit) => theyRing(words, hit.from, hit.count)) ? heard : undefined; // "it is cold, Thomas is ill": a bent verb with more around it is a word
  const behind = said.slice(Math.max(0, ...hits.map((hit) => hit.from + hit.count))); // "Call Thomas and then I would like" is no order yet
  if (wants && alone && reportedEnding(words)) return rest;
  if (wants && alone && !(input.amid && behind.some((word) => word !== 'an'))) {
    if (hits.length) return hits.length === 1 && hits[0].full ? act(wants.kind, hits[0].target) : ask(wants.kind, hits.map((hit) => hit.target));
    if (wants.kind === 'join') { // "join the meeting": the one that runs
      if (now.length === 1) return act('join', now[0]);
      if (input.final && meetings.length) return ask('join', now.length ? now : meetings);
      if (!input.final) return rest;
    }
  }

  // Side by side, because the person waits.
  const checking = over?.order === 'task' ? over : !input.amid && !input.asked ? checkEnd() : undefined;
  const [wholeReading, order] = await Promise.all([read(words, !!input.final), checking]);
  const reading = ordered(wholeReading, words);
  const own = unnamed(reading);
  if (own !== words) return without(own, reading);
  if (order) return (await close(order, reading)) ?? rest;
  // A weaker guess at the end of a dictation must not turn a quoted order into a real call or a post.
  if (checking && reading && !reading.back && (reading.want === 'call' || reading.want === 'join' || reading.want === 'tell')) {
    const target = all.find((one) => one.id === reading.place?.id);
    if (reportedEnding(words) || (target && orderIn(words, target).before)) return rest;
  }
  // On Android a plain note can post the whole visible draft to the open chat. A mention alone,
  // even one we cannot place, must not do that. Explicit destinations and end orders stand on their own.
  const mentions = input.tasksDestination && mentionsMoonwalk(whole);
  if (!reading) { // no model: what the lists know, and nothing guessed
    if (mentions) return rest;
    if (notes(words)) return { kind: 'note', text: words };
    const among = hits.map((hit) => hit.target);
    return wants && input.final ? ask(wants.kind, among, input.places && saysMore(whole, among) ? words : '') : rest;
  }
  const sure = reading.sure >= SURE;
  const held = heldOf(reading, words);
  if (held) return held.asks ?? rest;
  const timed = input.places && sure && reading.at !== undefined;
  if (mentions && !timed && (reading.want === 'task' || reading.want === 'note')) {
    if (input.draft || input.amid || reading.at !== undefined || reading.want !== 'task' || !moonwalk(words)) return rest;
    return sure && (input.final || reading.done) ? { ...placed('note', words, reading), tasks: true } : goesOn(reading);
  }
  const first = /^(task|note|stop|tell)$/.test(reading.want) && reading.at === undefined && input.places && !input.amid ? rungFirst(words, all, reading) : [];
  if (first.length) return ask(kindOf(first[0], 'call'), first, words); // a question costs a yes, a silent note costs the call
  switch (reading.want) {
    case 'call':
    case 'join': {
      const target = all.find((one) => one.id === reading.place?.id);
      if (target && input.amid && tellsOn(target, words)) return rest;
      if (target && (short && !input.amid ? sure : reading.sure >= VERY_SURE)) return whomOf(target, reading, words) ?? callOf(target, reading, words);
      if (input.amid || !(short || reading.back)) return rest; // in a longer dictation a call that is not very sure is a part of it
      const kept = keptBy(words, reading, target);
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
    case 'note': return placed('note', words, reading);
    case 'task':
      return whole.length <= TASK_WORDS && reading.sure >= VERY_SURE ? placed('note', words, reading) : goesOn(reading);
    case 'stop': // a longer dictation is not gone on the model's word: it goes back, and the phone keeps it as a draft
      if (reading.sure < VERY_SURE || !(short || (input.places && last.length <= STOP_WORDS))) return rest;
      return short ? { kind: 'stop' } : { kind: 'stop', text: words };
    case 'end': {
      const request = sure ? nearlyEnded(words) : undefined;
      return request ? sending(request, await read(request, true)) : rest;
    }
    default: return rest; // talk near the phone, or the sentence goes on
  }
}

/** The answer to a question back: one of the names it said, "the first one", yes to a single one – else anyone of the company named now, each with nothing else said; everything more is the model's to read. Undefined: no answer but a wish of its own. */
async function answered(input: SpokenInput, asked: SpokenAsk, among: CallTarget[], all: readonly CallTarget[], running: ReadonlySet<string>, read: Reads): Promise<SpokenCommand | undefined> {
  const { action, text: about = '' } = asked;
  const kindOf = (target: CallTarget) => (action !== 'tell' && among.includes(target) ? action : target.room || running.has(target.id) ? 'join' : 'call');
  const done = (target: CallTarget): SpokenCommand => (action === 'tell' ? { kind: 'send', text: about, to: toOf({ ...target, kind: 'chat' }) } : act(kindOf(target), target, about));
  const byModel = (command: SpokenCommand): SpokenCommand => (command.kind !== 'stop' && command.kind !== 'more' && command.kind !== 'moonwalk' ? { ...command, byModel: true } : command); // the words may say more than whom: they are kept
  const said = plain(input.words);
  const wordsOf = (hits: ReturnType<typeof heardNames>) => hits.flatMap((hit) => said.slice(hit.from, hit.from + hit.count));
  /** Nothing was said but `these` and the words around an answer. A no turns down what was asked, so with one of those it is the model's to read, unless who is meant comes behind it ("The second one. No." rang her) – and so is "call Thomas" where a message was asked about: it would be posted. */
  const only = (these: readonly string[], no: boolean) => said.every((word, n) => these.includes(word) || (FILLER.has(word) && !(action === 'tell' && RINGS.has(word))) || AROUND.has(word) || YES.test(word) || (no && NO.test(word) && said.slice(n + 1).some((next) => these.includes(next))));
  const named = wordsOf(heardNames(said, among)); // "Anna, the second one"
  const picked = byPlaceOrNumber(said, among, all, named, only);
  if (picked && 'pick' in picked) return done(picked.pick);
  if (picked) return (picked.more ? byModel : (command: SpokenCommand) => command)(ask(action, picked.again.length ? picked.again : among, about)); // two have that number, or nobody has: asked again, and nothing goes out
  if (among.length === 1 && YES.test(said[0] ?? '') && only(named, false)) return done(among[0]);
  if (among.length > 1 && YES.test(said[0] ?? '') && only([], false)) return input.final ? ask(action, among, about) : { kind: 'more' }; // a yes does not say which of two
  if (said.length === 1 && NO.test(said[0])) return { kind: 'stop' };
  for (const targets of [among, all]) {
    const hits = namesIn(said, targets);
    if (!hits.length || !only(wordsOf(hits), !hits.some((hit) => among.includes(hit.target)))) continue;
    if (hits.length === 1) return done(hits[0].target);
    if (!among.length) return ask(action, hits.map((hit) => hit.target), about); // "Call whom?" – "Anna Meyer": one of two
  }
  if (!said.length && !input.final) return { kind: 'more' };
  const question = `${{ call: 'Call', join: 'Join', tell: 'Send it to' }[action]} ${among.map((target) => target.name).join(' or ') || 'whom'}?`;
  const reading = said.length ? await read(input.words.trim(), !!input.final, { text: question, wish: action }) : undefined;
  if (reading && reading.sure >= SURE) {
    const rings = reading.want === 'call' || reading.want === 'join', wait = rings && (reading.at !== undefined || callsLater(said, all)); // a call for later rings nobody now
    const target = rings || (action === 'tell' && reading.want === 'tell') ? all.find((one) => one.id === reading.place?.id) : undefined;
    const news = action === 'tell' && about && target && !rings ? newMessage(input.words.trim(), about, target, among, all, !!input.locked) : undefined;
    if (action !== 'tell' && !rings && !about && OWN.has(reading.want)) return undefined;
    const instead = action === 'tell' && rings, kept = news?.text ?? (target && (wait || (instead && moreOnCall(said, target, all))) ? [about, input.words.trim()].filter(Boolean).join(' ') : about); // "no, call Thomas instead": he is called, and the phone keeps the message, with what more was said
    const still = heardNames(said, among).map((hit) => hit.target); // of those it was asked about, the words must not name several still; anyone else as with a first wish
    const others = !target ? [] : !among.includes(target) ? alike(target, all, said) : still.length > 1 || (still.length && !said.some((word) => word === 'not' || word === 'nicht')) ? still.filter((one) => one !== target) : [];
    // one of those it was asked about is asked about alone when the words do not show it is them ("the one with the taxes"); anybody else, a name with a "no" behind it, and what is no yes to them, is asked about once more
    const whom = target && (unheard(target, all, input.words, { sure: among.includes(target) ? 1 : reading.sure, back: [] }) ?? refused(target, among, all, input.words, { yes: YES.test(said[0] ?? ''), instead }));
    if (target && whom) return byModel(ask(instead ? kindOf(target) : action, beside(whom, target), kept));
    if (news?.clean && !others.length) return news.answer; else if (target && !others.length && !news && !wait && shows(said, target, among)) return instead && only([...wordsOf(heardNames(said, [target])), ...said.filter((word) => RINGS.has(word) || /^(instead|stattdessen|lieber|one|first|second|third|erste[nrs]?|zweite[nrs]?|him|ihn)$/.test(word))], true) ? act(kindOf(target), target, about) : byModel(instead ? act(kindOf(target), target, kept) : done(target));
    if (target && (instead || !among.length || input.final)) return byModel(ask(instead ? kindOf(target) : action, [...new Set([target, ...others, ...(news?.among ?? [])])], kept));
    if (reading.want === 'stop') return { kind: 'stop' };
  }
  return input.final ? { kind: 'request', text: [about, input.words.trim()].filter(Boolean).join(' ') } : { kind: 'more' };
}
