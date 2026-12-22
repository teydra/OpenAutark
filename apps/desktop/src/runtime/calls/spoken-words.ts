// The command words after "Hey Autark" as recognizers write them (Stanislaus, 22.12.2026: "Hey Autark, call Thomas … Join
// Meeting so und so … Send to Task oder Send to Autark"). From a metre away the words come back bent: "Kruft Thomas an" for
// "Ruf Thomas an", "Dritte Montagsrunde bei", "Schickt es einen Outtag", "Send to Orta", "Abwischen" for "Abbrechen" (the
// emulator's runs of 22.12.2026). So a word counts by its sound, but a bent one only where hardly anything else can stand: in
// the verb's whole frame ("… an", "… bei"), right before an exact name, or behind "send to". A chat's name is never "Autark".
// Owns: the lists, the sounds, and where the send words start. Never: the chats, the model, or what the words lead to
// (spoken-command.ts).

/** A command is short; what is longer is a request, whatever verb stands in it. */
export const COMMAND_WORDS = 14;
/** The verb stands near the start ("could you please call …") or at the very end ("ich will Thomas anrufen"). */
const LEAD = 5;
/** How far a word may sound off "autark" behind "send to": as far as the wake word may (apps/android, WakeWord.SOUND_OFF). */
const SOUND_OFF = 6;
/** … where the words around it fit less well: "einen" for "an", an article, two words. */
const SOUND_NEAR = 3;
/** A chat's name this close to the word is meant instead ("Otto", "Olta" for "Orta"; not yet "Anna"). */
const NAME_NEAR = 4;

/** "Oh no cancel": a sentence that may be the stop word's. A longer one that ends with it is a request ("… and if it fails, stop"). */
const STOP_WORDS = 3;

const STOP = new Set(['stop', 'stopp', 'abbrechen', 'abbruch', 'cancel']);
const CALL = new Set(['call', 'ring', 'phone', 'dial', 'ruf', 'rufe', 'ruft', 'anrufen', 'anruf', 'telefonieren', 'telefonier', 'telefoniere']);
/** "I want to talk to Thomas": a call when nothing else is said; "talk to Thomas about it" is a request. */
const TALK = new Set(['talk', 'speak', 'reden', 'sprechen']);
const JOIN = new Set(['join', 'beitreten', 'tritt', 'trete', 'enter']);
const MEETING = new Set(['meeting', 'meetings', 'besprechung', 'konferenz', 'raum', 'room', 'standup', 'daily']);
/** Words around a name that say nothing of their own. */
export const FILLER = new Set([...CALL, ...JOIN, ...MEETING, 'please', 'bitte', 'mal', 'jetzt', 'now', 'an', 'the', 'a', 'den', 'die', 'das', 'dem', 'der', 'ein', 'eine', 'einen', 'einer', 'ich', 'i', 'will',
  'want', 'to', 'mochte', 'mit', 'with', 'can', 'could', 'you', 'kannst', 'du', 'me', 'mich', 'in', 'ins', 'bei', 'dann', 'then', 'so', 'okay', 'ok', 'und', 'and', 'would', 'like', 'zu', 'zum', 'zur', 'im', 'hey', 'autark']);

/** "ruf", "tritt", "call", "join" and the stop words as they were heard, or a sound beside it. */
const RUF = /^[bcdfgkpt]{0,2}r(u|ue|o|oo|ou)(f+|ph|gh|v|w)(e|en|t|st)?$/;
const TRITT = /^(3|[bdt]?r[ei]t+(e|en|er|es|s|st)?)$/;
const COL = /^[ck](a|o|oa|oo|au)(l|ll|le|hl|ld|lled|lls|lling)$/;
const JOI = /^(joi?n(s|ed|ing)?|joh?n|joan|coin|gin)$/;
const STOP_LIKE = /^(s(ch)?to[bp]+(t|ed)?|a[bp]+\p{L}{0,4}chen|[ck][aou]u?n(t?s|c)[aei]*[lr]?s?)$/u;
const TASK = /^(tasks?|tasc|tusk|aufgaben?)$/;
/** Words that sound close to "autark" and are something else that is sent, or that things are sent to. */
const OTHERS = new Set(['adac', 'autor', 'autorin', 'altar', 'auftrag']);

const SEND = '(?:send(?:e|en|et|s)?|sent|cent|schick(?:e|en|t|s|[\'’]s)?|abschicken|absenden)';
const NAME = '\\p{L}+(?:[\\s-]\\p{L}+){0,2}';
/** The words end with "send (it) to <to>", in one word too ("Santa Orta"), "an <an> senden" or "als Aufgabe senden". */
const SENDS = new RegExp(`^(?<text>.*?)[\\s.,;:!?–-]*\\b(?:und\\s+|and\\s+)?(?:${SEND}\\s+(?:(?:it|this|that|es|das|dies|sie)\\s+)?(?<by>to|two|too|tu|an|zu|als|as|ein|einen)[\\s,]+(?:(?<the>the|a|den|die|eine)\\s+)?(?<to>${NAME})`
  + `|(?:an\\s+(?<an>${NAME})|als\\s+(?<als>aufgabe))\\s+(?:senden|schicken|abschicken)|(?:s[ae]nt|cent)(?:a|er)\\s+(?<one>${NAME}))$`, 'isu');
/** "send to" as an English recognizer also writes it ("Center Order", "sensible of arc"): a reason to ask the model, no more. */
const SEND_LIKE = '(?:s[ae]nt|cent)(?:er|re|a|ar)|sender|sensible';
/** The last few words from a send word on, whatever follows it. */
const SEND_TAIL = new RegExp(`[\\s.,;:!?–-]*(?:\\b(?:und|and)\\s+)?\\b(?:${SEND}|${SEND_LIKE})(?:[\\s,'’-]+[\\p{L}\\p{N}]+){0,5}[\\s.!?…]*$`, 'iu');
const SEND_WORD = new RegExp(`^${SEND}$`, 'iu');
const SENT_LIKE = new RegExp(`^(?:${SEND_LIKE})$`, 'u');

export function plain(text: string): string[] {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}+/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words without what the cut behind "Hey Autark" left of the name ("-k, ich brauche …"). */
export const opened = (words: string): string => words.trim().replace(/^(?:[-–]\s*(?:ck|k|g)(?=[\s.,;:!?-]))?[\s.,;:!?…–-]+/u, '');

/** How a word sounds, German or English, roughly: the same for the spellings a recognizer mixes up. */
export function soundOf(word: string): string {
  return plain(word).join('')
    .replace(/sch|sh/g, 's').replace(/ph/g, 'f').replace(/th|dt/g, 't').replace(/ck|c|q/g, 'k').replace(/tz|z/g, 's')
    .replace(/ai|ei|ey|ay/g, 'ai').replace(/ie|ee|y/g, 'i').replace(/v|w/g, 'f').replace(/([aeiou])h/g, '$1').replace(/(.)\1+/g, '$1');
}

/** One letter per sound; a, e and o for all vowels, no h: the phone's WakeWord.sound, so both sides forgive the same. */
function coarse(word: string): string {
  return word.replace(/gh(?=t)/g, '').replace(/que?$/, 'k').replace(/sch/g, 's').replace(/ch|ck|qu|[cqgx]/g, 'k').replace(/th|dt|d/g, 't').replace(/ph/g, 'f').replace(/h/g, '')
    .replace(/au|aw|ou|ow|oa|oo|u/g, 'o').replace(/ei|ey|ay|ai|ee|ie|ea(?!r)|[iy]/g, 'e').replace(/(.)\1+/g, '$1');
}

const vowel = (sound: string): boolean => 'aeo'.includes(sound);
/** What one sound too many or too few counts. */
const weight = (sound: string): number => (sound === 'r' || sound === 'l' ? 1 : vowel(sound) ? 3 : 4);

/** How far two words sound apart: what hearings mix up or drop (r, l for r, a for o) counts little, the rest much (WakeWord.soundOff). */
function soundsOff(word: string, like: string): number {
  const name = coarse(like);
  let row = [0];
  for (const sound of name) row.push(row[row.length - 1] + weight(sound));
  for (const sound of coarse(word)) {
    const next = [row[0] + weight(sound)];
    for (let j = 1; j <= name.length; j++) {
      const other = name[j - 1];
      const swap = sound === other ? 0 : (sound === 'l' && other === 'r') || ('ao'.includes(sound) && 'ao'.includes(other)) ? 1 : vowel(sound) === vowel(other) ? 3 : 7;
      next.push(Math.min(row[j] + weight(sound), next[j - 1] + weight(other), row[j - 1] + swap));
    }
    row = next;
  }
  return row[name.length];
}

/** "autark" as recognizers spell it: autark, autarc, auto arc, otark, au tark, Autotag. */
const isAutark = (word: string): boolean => /^(au|o|ou|au?to|h?au)t{0,2}h?(ark|arc|ak|ag|arg|arch|aark|arck|arks)$/.test(word) || word === 'autarkt';

/** A word that sounds like "autark" ("Orta", "Outtag"), but not one that is as close to a name in `names`, and no other word for certain. */
function soundsAutark(word: string, names: readonly string[], limit: number): boolean {
  if (isAutark(word)) return true;
  if (OTHERS.has(word) || !/^h?[aeiou]/.test(word) || !/[rkgcq]/.test(word)) return false; // "Uta", "Otto", "Dirk"
  const off = soundsOff(word, 'autark');
  return off <= limit && !names.some((name) => plain(name).some((part) => part.length > 2 && !isAutark(part) && soundsOff(word, part) <= Math.min(off, NAME_NEAR)));
}

/**
 * The words end with "send to Autark" / "send to task" ("schick das an Autark", "als Aufgabe senden"): what stands before them, else
 * undefined. Phrases that hardly end a request by themselves. `names`: the chats', which a bent word is never taken from.
 */
export function sendWords(words: string, names: readonly string[] = []): string | undefined {
  const groups = SENDS.exec(words.trim().replace(/[\s.!?…,;:–-]+$/u, ''))?.groups;
  if (!groups) return undefined;
  const heard = plain(groups.to ?? groups.an ?? groups.als ?? groups.one ?? '');
  const to = heard.join('');
  const ein = /^ein/i.test(groups.by ?? '');
  return (!ein && !groups.one && TASK.test(to)) || soundsAutark(to, names, ein || groups.the || heard.length > 1 ? SOUND_NEAR : SOUND_OFF) ? groups.text.trim() : undefined;
}

/** What stands before the last send word near the end, for send words only the model understood; all of it when there is none. */
export function beforeSend(words: string): string {
  const at = words.search(SEND_TAIL);
  return (at < 0 ? words : words.slice(0, at)).replace(/[\s.,;:!?…–-]+$/u, '').trim();
}

/** The words up to the last sentence, and that sentence. */
export function lastSentence(words: string): { before: string; last: string } {
  const at = Math.max(0, words.search(/[^.!?…\n]+[.!?…\s]*$/u));
  return { before: words.slice(0, at).trim(), last: words.slice(at).trim() };
}

/** The last thing said is a stop word and nothing else. One that only sounds like it ("Abwischen.") counts when it is all that was said. */
export function stops(words: string): boolean {
  const said = words.replace(/[\s.!?…,;]+(bitte|please)[\s.!?…]*$/iu, '');
  const last = plain(said.split(/[.!?…,;]+/u).filter((part) => part.trim()).at(-1) ?? '');
  return last.length === 1 && (STOP.has(last[0]) || (plain(said).length === 1 && STOP_LIKE.test(last[0])));
}

/** The verb of a short command, and as it was heard where it is one only with nothing else around it: a bent one, or "talk to". `names`: where an exact name starts; a bent English verb counts only right before one. */
export function verb(said: readonly string[], names: readonly number[] = []): { kind: 'call' | 'join'; heard?: string } | undefined {
  const lead = said.slice(0, LEAD);
  const near = [...lead, ...said.slice(-1)];
  if (near.some((word) => JOIN.has(word))) return { kind: 'join' };
  if (near.some((word) => CALL.has(word))) return { kind: 'call' };
  const talk = near.find((word) => TALK.has(word));
  if (talk && names.length) return { kind: 'call', heard: talk };
  const german = said.at(-1) === 'bei' ? { kind: 'join' as const, like: TRITT } : said.at(-1) === 'an' ? { kind: 'call' as const, like: RUF } : undefined;
  const heard = german && lead.find((word, at) => german.like.test(word) && !names.includes(at));
  if (german && heard) return { kind: german.kind, heard };
  for (const [kind, like] of [['call', COL], ['join', JOI]] as const) {
    const at = lead.findIndex((word, n) => like.test(word) && !names.includes(n) && names.includes(said[n + 1] === 'the' ? n + 2 : n + 1));
    if (at >= 0) return { kind, heard: lead[at] };
  }
  return undefined;
}

/** What the last words may be meant as: a command word stands in them, though it may as well belong to a request ("… and send it to Thomas"). */
export function mayMean(last: readonly string[], names: readonly string[]): { call: boolean; send: boolean; stop: boolean } {
  const end = last.at(-1) ?? '';
  return {
    call: last.some((word) => CALL.has(word) || JOIN.has(word) || TALK.has(word)),
    send: last.some((word) => SEND_WORD.test(word)) || last.slice(-4).some((word) => SENT_LIKE.test(word)) || TASK.test(end) || soundsAutark(end, names, SOUND_NEAR),
    stop: (last.length <= STOP_WORDS && STOP.has(end)) || (last.length === 1 && STOP_LIKE.test(end)),
  };
}
