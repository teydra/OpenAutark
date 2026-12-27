// A last check of the whole utterance against the proposed action. The closing reader may have seen only
// an order at the end; the ordinary reading may have kept only the first recipient. Neither gets to act
// on a fragment. These checks may keep the words or ask a question, never start a call or send a message.
// Owns: written quotations, repeated destinations and calls with something to say. Never: reads a model.

import type { SpokenAsk, SpokenJudged } from '../../shared/model/call-spoken.ts';
import type { CallTarget } from './auto-target.ts';
import { heardNames } from './spoken-names.ts';
import { calling, givenUp, pieces, plain, stops, tellsBehind } from './spoken-words.ts';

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

function redirected(words: readonly string[], all: readonly CallTarget[], command: SpokenJudged): boolean {
  const no = repeated(words, all);
  if (no < 0) return false;
  const next = heardNames(words.slice(no + 2), all).filter((hit) => hit.from === 0);
  return !(next.length === 1 && (command.kind === 'note' || command.kind === 'send') && command.to?.kind === 'chat' && command.to.id === next[0].target.id);
}

/** Even without a full stop the person may have started again after giving up an order. */
function fresh(text: string): boolean {
  const parts = pieces(text);
  if (parts.slice(0, -1).some((piece) => givenUp(piece))) return true;
  const tail = plain(parts.at(-1) ?? '');
  for (let n = 2; parts.length > 1 && n < tail.length && n <= 6; n++) {
    if (givenUp(tail.slice(0, n).join(' ')) && !givenUp(tail.join(' '))) return true;
  }
  return false;
}

interface Turn {
  asked?: SpokenAsk;
  words: string;
  amid?: boolean;
  places?: boolean;
  closingOnly?: boolean;
  final?: boolean;
}

/** All three ways out (ordinary, end word, closing order) must agree with the context. */
export function inContext(input: Turn, all: readonly CallTarget[], command: SpokenJudged): SpokenJudged {
  const text = input.words;
  if (command.meant && command.meant !== 'yes') return command;
  if (command.kind === 'stop') {
    // The model stopped at "Never mind" and discarded "Buy milk." Keep both as a draft.
    return command.text === undefined && !stops(text) && fresh(text) ? { kind: 'stop', text } : command;
  }
  if (command.kind === 'request' || (command.kind === 'more' && !command.done)) return command;
  const rest: SpokenJudged = input.final || input.closingOnly ? { kind: 'request', text } : { kind: 'more' };
  const words = plain(text);
  if (onPaper(words)) {
    // "Tell Hanna the note says buy milk." The recipient of this message came before the quotation.
    const to = (command.kind === 'note' || command.kind === 'send') && command.to;
    if (!to || !write.test(words[0]) || !heardNames(words.slice(1), all).some((hit) => hit.from === 0 && hit.target.id === to.id)) return rest;
  }
  const ask = input.places && !input.amid && !input.closingOnly;
  const prior = input.asked;
  if (prior?.action === 'tell' && prior.text && !prior.among.length && repeated(plain(prior.text), all) >= 0) {
    // For "send to whom?" a bare yes gives no name. A model guess must not restore the old one.
    const id = command.kind === 'call' || command.kind === 'join' ? command.conversationId
      : 'to' in command ? command.to?.id : undefined;
    if (!id || !heardNames(words, all).some((hit) => hit.target.id === id)) return { kind: 'ask', action: 'tell', text: prior.text, among: [] };
  }
  if (redirected(words, all, command)) return ask ? { kind: 'ask', action: 'tell', among: [], text } : rest;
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
  return { kind: 'ask', action: 'call', among: hits.slice(0, 3).map(({ target }) => ({ conversationId: target.id, name: target.name })), text };
}
