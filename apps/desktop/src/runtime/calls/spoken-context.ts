// A last check of the whole utterance against the proposed action. The closing reader may have seen only
// an order at the end; the ordinary reading may have kept only the first recipient. Neither gets to act
// on a fragment. These checks may keep the words or ask a question, never start a call or send a message.
// Owns: written quotations, repeated destinations and calls with something to say. Never: reads a model.

import type { SpokenAsk, SpokenJudged } from '../../shared/model/call-spoken.ts';
import type { CallTarget } from './auto-target.ts';
import { ask as askChoices } from './spoken-choices.ts';
import { heardNames } from './spoken-names.ts';
import { uncalled } from './spoken-whom.ts';
import { asksToRing, calling, ended, FILLER, givenUp, pieces, plain, saidFirst, saysSo, stops, tellsAt, tellsBehind, verb } from './spoken-words.ts';

/** Speech recognizers often give neither quotation marks nor a colon. Look for an introduction to
 * written words, not just "note": "Make a note. Call Thomas." can be a real order. */
function onPaper(words: readonly string[]): boolean {
  const line = words.join(' ');
  return /\b(?:note|card|sign|label|message|letter|text|screen|page|line) (?:read|reads|says|said|shows|showed) |\b(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) (?:lautet|lautete|sagt|sagte|zeigt) /u.test(line)
    || /\b(?:line|sentence|word|instruction|phrase) (?:on|in|of|from) (?:the |my |that )?(?:note|card|sign|label|message|letter|screen|page) /u.test(line)
    || /\b(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) (?:[\p{L}\p{N}]+ ){0,6}(?:stand|steht|lautet|lautete) |\b(?:stand|steht) (?:auf|in) (?:dem |der |diesem |dieser )?(?:zettel|schild|karte|notiz|nachricht|brief|text|seite) /u.test(line);
}

/** "Tell Thomas. No, tell Lara." Even when Lara is not a contact, Thomas has been withdrawn.
 * A name somewhere in the message body is not evidence that the new instruction named that person. */
const write = /^(tell|text|ask|inform|message|write|sag|sage|sagt|schreib|schreibe|frag|frage)$/;
function repeated(words: readonly string[], all: readonly CallTarget[]): number {
  const no = words.findLastIndex((word, i) => /^(no|nein|nee|ne)$/.test(word) && write.test(words[i + 1] ?? ''));
  if (no < 2) return -1;
  const first = words.slice(0, no).findLastIndex((word) => write.test(word));
  if (first < 0 || !heardNames(words.slice(first + 1, no), all).some((hit) => hit.from === 0 && hit.from + hit.count === no - first - 1)) return -1;
  return no;
}

/** When the corrected message itself quotes another correction, only look at the address before
 * the quote. With no such address, still check inside it so that it cannot redirect the message. */
function redirect(text: string, all: readonly CallTarget[]): number {
  const before = text.split(/["“„«»]/u, 1)[0];
  const lead = repeated(plain(before), all);
  return before === text || lead >= 0 ? lead : repeated(plain(text), all);
}

/** A longer name in the body must not hide a shorter, complete name at the start. */
function addressed(words: readonly string[], all: readonly CallTarget[]) {
  const start = words.slice(0, 8);
  const hits = all.flatMap((target) => heardNames(start, [target])).filter((hit) => hit.from === 0);
  const most = Math.max(0, ...hits.map((hit) => hit.full));
  return hits.filter((hit) => hit.full === most);
}

/** Strip the routing words from a corrected message, never from the body it quotes. Take the
 * original spelling, punctuation and numbers from the actual outbound text, not the normalized
 * words or the entire input (the end word and a closing instruction may already be gone). */
function payload(text: string, all: readonly CallTarget[], picked: boolean): string | undefined {
  const words = plain(text), no = redirect(text, all);
  if (no < 0) return undefined;
  const names = addressed(words.slice(no + 2), all);
  // A fresh answer can supply a name we did not know, e.g. "tell Lara that …" — "Clara".
  const count = names[0]?.count ?? (picked && /^(that|dass)$/.test(words[no + 3] ?? '') ? 1 : 0);
  if (!count || names.some((hit) => hit.count !== count)) return undefined;
  const tokens = [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)];
  const end = tokens[no + 1 + count];
  if (!end || tokens.length !== words.length || !tokens[no + 2 + count]) return undefined;
  return text.slice(end.index + end[0].length).replace(/^[\s,.:;!?，。！？]+/u, '');
}

/** An explicit quote inside an already addressed message is content, never a new destination. */
function quoted(text: string, words: readonly string[], no: number, all: readonly CallTarget[]): CallTarget | undefined {
  const from = words.slice(0, no).findLastIndex((word) => write.test(word));
  const lead = words.slice(0, from), verb = lead.findIndex((word) => write.test(word));
  const before = text.split(/["“„«»]/u, 1)[0];
  if (verb < 0 || (plain(before).length > from && !lead.some((word) => /^(exactly|quote|verbatim|wortlich|genau|zitat)$/.test(word)))) return undefined;
  const outer = heardNames(lead.slice(verb + 1), all).filter((hit) => hit.from === 0);
  return outer.length === 1 ? outer[0].target : undefined;
}

/** Even without a full stop the person may have started again after giving up an order. */
function fresh(parts: readonly string[]): boolean {
  if (parts.slice(0, -1).some((piece) => givenUp(piece))) return true;
  const tail = plain(parts.at(-1) ?? '');
  for (let n = 2; parts.length > 1 && n < tail.length && n <= 6; n++) {
    if (givenUp(tail.slice(0, n).join(' ')) && !givenUp(tail.join(' '))) return true;
  }
  return false;
}

/** The recognizer can omit every pause. A new task after "cancel that" does not
 * revive a call. Match the last withdrawal, not the first of several corrections. */
function cancellation(words: readonly string[]) {
  const line = words.join(' ');
  const drop = / (?:never ?mind(?: it| that)?|(?:forget|scratch|skip|drop|cancel|leave)(?: about)? (?:it|that)|(?:cancel|forget) (?:the|this) (?:call|meeting)|cancel|stop|stopp|abbrechen|abbruch|lass (?:es|das|mal|gut sein)|vergiss (?:es|das)|(?:doch|lieber) nicht|olvidal[oa]|dejal[oa]|cancela|laisse tomber|oublie ca)(?= |$)/g;
  const last = [...line.matchAll(drop)].at(-1);
  if (!last) return;
  const before = line.slice(0, last.index).split(' ');
  if (!asksToRing(before)) return;
  const end = last.index + last[0].length;
  return { before, prefix: line.slice(0, end), after: end === line.length ? [] : line.slice(end + 1).split(' ') };
}

/** A renewal must name the proposed chat itself with the right verb. A bare mention
 * or a request to join an existing meeting must not start a new call. */
function direct(words: readonly string[], all: readonly CallTarget[], action?: 'call' | 'join', id?: string): boolean {
  return heardNames(words, all).some((hit) => {
    const order = verb(words.slice(0, hit.from));
    return order && (!action || order.kind === action) && (!id || hit.target.id === id)
      && words.every((word, i) => FILLER.has(word) || (i >= hit.from && i < hit.from + hit.count));
  });
}

/** Tasks can hand a cancelled call to a helper. Check the actual outgoing words, also
 * when recognition ran the cancellation into the call or the next request. */
function withdrawnCall(text: string, needMore = false): boolean {
  const parts = pieces(text);
  const from = parts.findIndex((piece) => {
    const words = plain(piece);
    return asksToRing(words) || verb(words)?.kind === 'join';
  });
  if (from < 0) return false;
  const order = parts.slice(from);
  if (!needMore && fresh(order)) return true;
  if (order.slice(1).some((piece, i) => (!needMore || i < order.length - 2)
    && (givenUp(piece) || /^(no|nein|nee)$/.test(plain(piece).join(' '))))) return true;
  const drop = cancellation(plain(text));
  return !!drop && (!needMore || drop.after.length > 0);
}

/** A report may itself contain a full command. Even a plain note goes to a task router on
 * some phones. Keep the whole quote in the draft instead, across a pause or without one. */
export function reported(text: string): boolean {
  const parts = pieces(text);
  return parts.some((piece, i) => {
    const words = plain(piece);
    // The start of "Ruf ... an" is sometimes cut off at a pause.
    if (words[0] === 'uf' && words.includes('an')) words[0] = 'ruf';
    return saidFirst(words) || (i > 0 && saysSo(parts[i - 1]) && (words.some(calling) || tellsAt(words) >= 0));
  });
}

interface Turn {
  asked?: SpokenAsk;
  words: string;
  amid?: boolean;
  places?: boolean;
  closingOnly?: boolean;
  locked?: boolean;
  final?: boolean;
}

/** All three ways out (ordinary, end word, closing order) must agree with the context. */
export function inContext(input: Turn, all: readonly CallTarget[], command: SpokenJudged): SpokenJudged {
  const text = input.words;
  if (command.meant && command.meant !== 'yes') return command;
  if (command.kind === 'stop') {
    // The model stopped at "Never mind" and discarded "Buy milk." Keep both as a draft.
    return command.text === undefined && !stops(text) && (fresh(pieces(text)) || withdrawnCall(text, true)) ? { kind: 'stop', text } : command;
  }
  if (command.kind === 'request' || (command.kind === 'more' && !command.done)) return command;
  const rest: SpokenJudged = input.final || input.closingOnly ? { kind: 'request', text } : { kind: 'more' };
  const words = plain(text);
  // Joining is just as audible as calling. A separate fresh order after the report still counts.
  if ((command.kind === 'join' || command.kind === 'call') && reported(text)) {
    const target = all.find((one) => one.id === command.conversationId);
    if (!target || uncalled(target, all, text)) return rest;
  }
  if (command.kind === 'call' || command.kind === 'join') {
    // "Never mind the time" and "lass es klingeln" modify the call, not cancel it.
    const modifier = /(?:\bnever\s*mind\s+(?:the|my|your|his|her)\s+[\p{L}\p{N}]+|\blass es klingeln)[.!?]*\s*$/iu;
    const drop = cancellation(modifier.test(text) ? plain(text.replace(modifier, '')) : words);
    if (drop) {
      if (/["“”„«»’']/u.test(text) || !direct(drop.before, all)
        || !direct(drop.after, all, command.kind, command.conversationId)) return rest;
      // Only remove this exact withdrawn order. An answer can carry an unrelated
      // earlier draft, even one quoting a cancelled call.
      if (command.text && command.text !== input.asked?.text) {
        if (plain(command.text).join(' ') !== drop.prefix) return rest;
        const { text: _old, ...renewed } = command;
        return renewed;
      }
    }
  }
  const sending = command.kind === 'note' || command.kind === 'send' || (command.kind === 'more' && command.done);
  // The explicit end word still sends the whole dictation to the selected destination. It
  // does not pick a person named inside the quote, nor can a quiet timeout stand in for it.
  const explicit = command.kind === 'send' && !command.to && ended(text, all.map((one) => one.name)) === command.text;
  // A confirmed "send it" cuts its order off the end. Automatic notes retain the whole
  // tail, even when the wake name at the start was cut. A reply can carry a prior draft.
  const automatic = sending && !explicit && !command.closing && !('tasks' in command && command.tasks)
    && !(command.kind === 'send' && command.to && command.text === input.asked?.text) && text.trimEnd().endsWith(command.text);
  if (onPaper(words) || (sending && !explicit && reported(text)) || (automatic && withdrawnCall(command.text))) {
    // "Tell Hanna the note says buy milk." The recipient of this message came before the quotation.
    const to = (command.kind === 'note' || command.kind === 'send') && command.to;
    if (!to || !write.test(words[0]) || !heardNames(words.slice(1), all).some((hit) => hit.from === 0 && hit.target.id === to.id)) return rest;
  }
  const ask = input.places && !input.amid && !input.closingOnly;
  const prior = input.asked;
  const corrected = (original?: string): SpokenJudged => {
    if (!sending || command.to?.kind !== 'chat') return rest;
    const body = payload(command.text, all, !!original);
    if (!body) return original ? { kind: 'request', text: original } : rest;
    // A locked phone would redirect a message for an outside person to the team without its address.
    return { ...command, text: body, ...(input.locked && command.to.people ? { hold: true } : {}) };
  };
  if (prior?.action === 'tell' && prior.text && redirect(prior.text, all) >= 0) {
    // For "send to whom?" a bare yes gives no name. A model guess must not restore the old one.
    const id = command.kind === 'call' || command.kind === 'join' ? command.conversationId
      : 'to' in command ? command.to?.id : undefined;
    if (!prior.among.length && (!id || !heardNames(words, all).some((hit) => hit.target.id === id))) return { kind: 'ask', action: 'tell', text: prior.text, among: [] };
    if (sending && command.text === prior.text) return corrected(prior.text);
  }
  const no = redirect(text, all);
  if (no >= 0) {
    const outer = quoted(text, words, no, all);
    if (outer) return sending && command.to?.kind === 'chat' && command.to.id === outer.id ? command : rest;
    const next = addressed(words.slice(no + 2), all);
    if (next.length === 1 && sending && command.to?.kind === 'chat' && command.to.id === next[0].target.id) return corrected();
    return ask ? { kind: 'ask', action: 'tell', among: [], text } : rest;
  }
  // "Ruf Thomas an und sag …": the first verb can be fused to the wake name and lost. The
  // second verb tells us what to say on the call, not that a message should go to Thomas.
  const an = words.findIndex((word, n) => word === 'and' ? /^(say|tell|ask|explain|mention)$/.test(words[n + 1] ?? '')
    : word === 'an' && words[n + 1] === 'und' && tellsBehind(words.slice(n + 2, n + 4)));
  if (an < 1) return command;
  let last = an;
  while (last > 0 && an - last < 3 && /^(please|now|bitte|mal|jetzt|doch|gleich|sofort|kurz)$/.test(words[last - 1])) last--;
  const hits = heardNames(words.slice(0, last), all).filter((hit) => hit.from + hit.count === last);
  if (!hits.length || (words[an] === 'and' && !hits.some((hit) => words.slice(0, hit.from).some(calling)))) return command;
  if (command.kind === 'call' || command.kind === 'join') {
    // Do not reinterpret a separate, later order ('Call Hanna and tell her ... Call Thomas.').
    if (words.slice(an + 2).some(calling) || hits.some((hit) => hit.target.id === command.conversationId && words.slice(0, hit.from).some(calling))) return command;
  }
  if (command.kind === 'ask' && command.action === 'call' && command.text) return command;
  if (!ask) return rest;
  return askChoices('call', hits.map(({ target }) => target), text);
}
