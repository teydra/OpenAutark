// Owns: whether a transcript of the sound the ear (word-ear.ts) took for "Hey Autark" really holds the words near its start,
// and what comes after them – the text check that keeps talk and music from starting anything. Ported from the phone
// (apps/android …/phoneuse/WakeWord.java: heard and after(text)); keep the two in step. Pure; never sends or keeps anything.
// Left out, on purpose, are the phone's second chances for words that only sound near (near, afterNear, afterSame): on a
// PC a miss costs a second try, a wrong start costs a send.

/** The take begins a moment before the words, so a word or two may come first: the greeting is one of the first LEAD words. */
const LEAD = 5;
/** The name in at most this many words ("auto ark", "oh tar"). */
const NAME_WORDS = 3;
// How far the first words may sound off "hey autark" (soundOff): plain, before a command, glued into a word, after "your".
const SOUND_OFF = 6, SOUND_COMMAND = 7, SOUND_GLUED = 3, SOUND_YOUR = SOUND_GLUED;
const VOWELS = 'aeo';

const GREETING = /(hey|hei|hej|hi|hay|he|ey|ei|eh|hallo|herr)(?![a-z])|(hey|hei|hi|hay)(?=[a-z])/y;
/** "call", "ruf", "join", "tritt" as recognizers write them. */
const COMMAND = /[^a-z0-9]*(call|cole?|cold|coal|kohl|[ck]?ruf+[et]?|gruf+t|join(ed|t)?|tritt|trete?|dritte?)(?![a-z0-9])/y;
/** A greeting, a few words that are no name of ours, and an English command: written down well, it is its own proof. */
const CALLED = /[^a-z0-9]*(hey|hei|hay|hi|he|hail|hear|here)(?:[^a-z0-9]+([a-z0-9]+)){1,4}?[^a-z0-9]+(?=(call|cole?|cold|coal|kohl|cool|join(ed|t)?)(?![a-z0-9]))/y;
/** … unless the word before the command makes a sentence of it ("He will call Thomas"). */
const SENTENCE = new RegExp(`^(?:to|will|can|could|should|would|did|do|does|you|we|i|they|he|she|it|let|us|please|and|then|just|not|don|t|ll|d|ve|re|s|must|may|might|shall|a|an|the|this|that`
  + `|his|her|my|your|its|is|was|are|were|be|been|had|has|have|never|always|also|first|last|next|one|who|if|when|but|in|on|for|with|by|so|said|says|come|there|guys|everybody|everyone|siri|google|alexa)$`);

interface Found { start: number; end: number; word: string }

function find(plain: string, from: number): Found | null {
  const word = /[a-z0-9]+/g;
  word.lastIndex = from;
  const hit = word.exec(plain);
  return hit ? { start: hit.index, end: word.lastIndex, word: hit[0] } : null;
}

const at = (pattern: RegExp, text: string, from: number): RegExpExecArray | null => { pattern.lastIndex = from; return pattern.exec(text); };

/** `text` in small letters without accents, letter by letter, so the places stay those of `text`. */
function plainOf(text: string): string {
  let plain = '';
  for (let i = 0; i < text.length; i++) plain += text[i]!.normalize('NFD').toLowerCase()[0]!;
  return plain;
}

/** `word` as it sounds, in either language: one letter per sound, a, e and o for all vowels, no h. */
function sound(word: string): string {
  return word.replace(/gh(?=t)/g, '').replace(/que?$/g, 'k').replaceAll('sch', 's').replace(/ch|ck|qu|[cqgx]/g, 'k').replace(/th|dt|d/g, 't')
    .replaceAll('ph', 'f').replaceAll('h', '').replace(/au|aw|ou|ow|oa|oo|u/g, 'o').replace(/ei|ey|ay|ai|ee|ie|ea(?!r)|[iy]/g, 'e').replace(/(.)\1+/g, '$1');
}

/** What one sound too many or too few counts. */
const weight = (c: string): number => (c === 'r' || c === 'l' ? 1 : VOWELS.includes(c) ? 3 : 4);

/** How far a sound is off "hey autark": what hearings mix up or drop (r, l for r, a for o) counts little, the t and the k much. */
function soundOff(said: string): number {
  const name = 'eotark';
  const row = [0];
  for (let j = 1; j <= name.length; j++) row[j] = row[j - 1]! + weight(name[j - 1]!);
  for (const c of said) {
    let corner = row[0]!;
    row[0] = row[0]! + weight(c);
    for (let j = 1; j <= name.length; j++) {
      const up = row[j]!, other = name[j - 1]!;
      const swap = c === other ? 0 : (c === 'l' && other === 'r') || ('ao'.includes(c) && 'ao'.includes(other)) ? 1 : VOWELS.includes(c) === VOWELS.includes(other) ? 3 : 7;
      row[j] = Math.min(up + weight(c), row[j - 1]! + weight(other), corner + swap);
      corner = up;
    }
  }
  return row[name.length]!;
}

/** How many letters `word` is off `name`. */
function off(word: string, name: string): number {
  const row = Array.from({ length: name.length + 1 }, (_, j) => j);
  for (let i = 1; i <= word.length; i++) {
    let corner = row[0]!;
    row[0] = i;
    for (let j = 1; j <= name.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(up + 1, row[j - 1]! + 1, corner + (word[i - 1] === name[j - 1] ? 0 : 1));
      corner = up;
    }
  }
  return row[name.length]!;
}

/** An English recognizer writes the name as English spells it ("Hey-oh-tar"): many letters off, but one sound at most. */
function soundsRight(word: string): boolean {
  const said = word.replace(/que?$/g, 'k').replace(/ck|qu|[cqg]/g, 'k').replace(/th|dt|d/g, 't').replace(/au|aw|ou|ow|oa|oh|or(?=t)/g, 'o').replace(/(.)\1+/g, '$1');
  return said.length >= 4 && off(said, 'otark') <= 1;
}

const stopBetween = (text: string, from: number, to: number, stops: string): boolean => [...text.slice(from, to)].some((c) => stops.includes(c));
const commandAt = (plain: string, from: number): boolean => at(COMMAND, plain, from) !== null;

/** The words starting at `start`, where they end, or -1; a name without its greeting counts only as the first word. */
function wordsAt(plain: string, start: number, first: boolean): number {
  const greeting = at(GREETING, plain, start);
  if (!greeting && !first) return -1;
  let from = greeting ? GREETING.lastIndex : start;
  let best = greeting ? 4 : 2; // without a greeting only the name itself goes
  let end = -1, name = '';
  for (let n = 0; n < (greeting ? NAME_WORDS : 1); n++) {
    const word = find(plain, from);
    if (!word || (n > 0 && stopBetween(plain, from, word.start, '.!?,;:\n'))) break;
    from = word.end;
    name += word.word;
    let far = off(name, 'autark') + n; // one word rather than two
    if (greeting && soundsRight(name)) far = Math.min(far, 3); // the least sure of those that count
    if (name.length >= 4 && name.length <= 9 && far < best) { best = far; end = from; }
  }
  return end;
}

/** Where the words end by the sound of the text's first words taken together, -1 when that is another sound. */
function soundEnd(plain: string): number {
  const begin = find(plain, 0)?.word ?? '';
  if (begin === 'you') return -1;
  const most = begin === 'your' ? SOUND_YOUR : SOUND_COMMAND;
  let best = most + 1, end = -1, glued = Math.min(most, SOUND_OFF) + 1, inside = -1, said = '';
  for (let n = 0, from = 0; n <= NAME_WORDS; n++) {
    const word = find(plain, from);
    if (!word || (n > 1 && stopBetween(plain, from, word.start, '.!?;:\n'))) break; // a comma may stand in the name
    for (let cut = word.start + 2; cut <= word.end - 3; cut++) {
      const far = soundOff(sound(said + plain.slice(word.start, cut)));
      if (far < glued && far <= (commandAt(plain, cut) ? SOUND_OFF : SOUND_GLUED)) { glued = far; inside = cut; }
    }
    from = word.end;
    said += word.word;
    const far = soundOff(sound(said));
    if (far < best && far <= (commandAt(plain, from) ? SOUND_COMMAND : SOUND_OFF)) { best = far; end = from; }
  }
  return end >= 0 ? end : inside;
}

/** Where the command starts behind words that were only heard wrong, -1 when none does (CALLED). */
function calledEnd(plain: string): number {
  const called = at(CALLED, plain, 0);
  if (!called || SENTENCE.test(called[2]!)) return -1;
  return called[1] === 'he' && /^(our|or|of)$/.test(called[2]!) ? -1 : CALLED.lastIndex; // "He missed our call"
}

/** Where in `text` the words end, -1 when they are not near its start. */
function wordsEnd(text: string): number {
  const plain = plainOf(text);
  // Canary writes the English greeting as "K." in front of this particular order.
  const k = /^[\s\p{P}]*k[\s\p{P}]+(?:au|o)tark\b(?=[\s\p{P}]+moon\s*(?:walk|work)\b)/u.exec(plain);
  if (k) return k[0].length;
  for (let n = 0, from = 0; n < LEAD; n++) {
    const word = find(plain, from);
    if (!word) break;
    from = word.end;
    const end = wordsAt(plain, word.start, n === 0);
    if (end >= 0) return end;
  }
  const end = soundEnd(plain);
  return end >= 0 ? end : calledEnd(plain);
}

/** Whether the text of a take's first seconds holds the words near its start: somebody called, it was no wrong reaction. */
export const heardWords = (text: string): boolean => wordsEnd(text) >= 0;

/** `text` without the "Hey Autark" near its start and what came before it; as it is when the words are not there. */
export function afterWords(text: string): string {
  let end = wordsEnd(text);
  if (end < 0) return text;
  const mark = text.lastIndexOf('⟦', end); // a place the PC was unsure of goes whole
  if (mark >= 0 && text.indexOf('⟧', mark) >= end) end = text.indexOf('⟧', mark) + 1;
  while (end < text.length && !/[\p{L}\p{N}"'(„“‚¿¡#@+-]/u.test(text[end]!)) end++;
  const rest = text.slice(end);
  return rest ? rest[0]!.toUpperCase() + rest.slice(1) : rest;
}
