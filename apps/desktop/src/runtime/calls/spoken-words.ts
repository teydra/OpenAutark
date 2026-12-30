// The command words after "Hey Autark" as recognizers write them (Stanislaus, 22.12.2026: "Hey Autark, call Thomas … Join
// Meeting so und so", and one end word, the same for everyone, that finishes a dictation). From a metre away the words come back
// bent: "Kruft Thomas an" for "Ruf Thomas an", "Dritte Montagsrunde bei", "Abwischen" for "Abbrechen" (the emulator's runs of
// 22.12.2026). So a word counts by its sound, but a bent one only where hardly anything else can stand: in the verb's whole frame
// ("… an", "… bei") or right before an exact name. The end word is two long words for that: hardly anything sounds like both.
// Owns: the lists, the sounds, and whether the end word was said or an order given up. Never: the chats, the model, or what the words lead to
// (spoken-command.ts).

import { END_WORD } from '../../shared/model/call-spoken.ts';

/** A command is short; what is longer is a request, whatever verb stands in it. */
export const COMMAND_WORDS = 14;
/** So short is a stop of its own at the end of a longer dictation: "Stopp.", "Forget it", "laisse tomber". */
export const STOP_WORDS = 4;
/** The verb stands near the start ("could you please call …") or at the very end ("ich will Thomas anrufen"). */
const LEAD = 5;
/** The end word as endings() gives the last words: small letters, in one piece. */
const END = plain(END_WORD).join('');
/**
 * How far the last words may sound off it (soundsOff; measured 22.12.2026, apps/android/hotword/README.md). Up to END_SURE they
 * are it, "Mischen komplett" (6): in 20 hours of other speech nothing came nearer than 15. Up to END_NEAR the helper model says.
 */
const END_SURE = 12;
const END_NEAR = 18;
/**
 * Said in two words, each is still its own half, at most so far off: "Mischen" 3, "compete" 1, "completed" 4 are, "Mieten" 6,
 * "Meeting" and "Meinung" 10, "kaputt" 12 are not. Off as a whole alone, "Mark the meeting complete" ended a dictation.
 */
const HALVES = plain(END_WORD).map((word, at) => ({ word, sure: at ? 5 : 4 }));
/** A recognizer writes it in up to so many pieces; three only as a reason to ask ("the mission is complete"). */
const END_PARTS = 3;

const STOP = new Set(['stop', 'stopp', 'abbrechen', 'abbruch', 'cancel']);
const CALL = new Set(['call', 'ring', 'phone', 'dial', 'ruf', 'rufe', 'ruft', 'anrufen', 'anruf', 'telefonieren', 'telefonier', 'telefoniere']);
/** "I want to talk to Thomas": a call when nothing else is said; "talk to Thomas about it" is a request. */
const TALK = new Set(['talk', 'speak', 'reden', 'sprechen']);
const JOIN = new Set(['join', 'beitreten', 'tritt', 'trete', 'enter']);
export const MEETING: ReadonlySet<string> = new Set(['meeting', 'meetings', 'besprechung', 'konferenz', 'raum', 'room', 'standup', 'daily']);
/** The verbs that ring somebody or open a meeting. */
export const RINGS: ReadonlySet<string> = new Set([...CALL, ...JOIN]);
/** What turns down the name or the word beside it. */
export const NOT = /^(not|nich?t?|don|dont|never|nie|pas|kein\w{0,2}|niet|nunca|jamais)$/;
/** Words around a name that say nothing of their own. */
export const FILLER = new Set([...RINGS, ...MEETING, 'please', 'bitte', 'mal', 'jetzt', 'now', 'an', 'the', 'a', 'den', 'die', 'das', 'dem', 'der', 'ein', 'eine', 'einen', 'einer', 'ich', 'i', 'will',
  'want', 'to', 'mochte', 'mit', 'with', 'can', 'could', 'you', 'kannst', 'du', 'me', 'mich', 'in', 'ins', 'bei', 'dann', 'then', 'so', 'okay', 'ok', 'und', 'and', 'would', 'like', 'zu', 'zum', 'zur', 'im', 'hey', 'autark']);

/** "ruf", "tritt", "call", "join" and the stop words as they were heard, or a sound beside it. */
const RUF = /^[bcdfgkpt]{0,2}r(u|ue|o|oo|ou)(f+|ph|gh|v|w)(e|en|t|st)?$/;
const TRITT = /^(3|[bdt]?r[ei]t+(e|en|er|es|s|st)?)$/;
const COL = /^[ck](a|o|oa|oo|au)(l|ll|le|hl|lde?|lled|lls|lling)$/;
const JOI = /^(joi?n(s|ed|ing)?|joh?n|joan|coin|gin)$/;
const STOP_LIKE = /^(s(ch)?t[oa]([bfp]+|ch)(t|ed)?|a[bp]+\p{L}{0,4}chen|[ck][aou]u?n(t?s|c)[aei]*[lr]?s?)$/u;

/** Verbs of calling, also told ("called", "llamó"), right before a name, and those that stand right behind one. More languages than `verb` knows: they start no call, they only say that a name stands there as the one who is rung. */
const RINGING = /^(call(s|ed|ing)?|r[iau]ng|phoned?|dial(l?ed)?|ruf(e|en|t)?|rief|llam(a|ar|e|o|ado|aste)|r?appel(le|les|er|ez|e)|chiam(a|are|ato|i|o)|telefon(a|e|ea)|lig(a|ar|ue|uei|ou)|(za)?dzwo[nń]\p{L}*|bel(len|t|de)?)$/u;
const RUNG = /^(an(ge|zu)?rufen|anruf(e|t|st)?|ara(d[iı]|d[iı]m|mak|r)?|gebeld)$/u;
/** Asking for somebody on the line in other words, and in languages the lists above do not know. They start no call either; that none of them was said speaks against one (asksToRing). */
const REACHES = /^(call\p{L}*|llama\p{L}*|chiama\p{L}*|connect|put|through|reach|line|telef\p{L}*|verb[iu]nd\p{L}*|durchstellen|erreich\p{L}*|klingel\p{L}*|wahl\p{L}*|leitung|durch|(an|auf|durch|zuruck)(zu)?(rufen|klingeln)|\p{L}+anruf|\p{L}+bellen|klingle|telephon\p{L}*|(k|c)onta[ck]t\p{L}*|contat\p{L}*|appels?|video(call|llama|chiama|chama|bel)\p{L}*|richiam\p{L}*|chama\p{L}*|marcale|pasame|ponme|videogespre\p{L}*|arasan\p{L}*|\p{L}+(dzwon|telefon)\p{L}*|aray\p{L}*|hablar?|cone[ck]ta\p{L}*|comunica\p{L}*|marca|parler|parlare|falar|joindre|pass(e|er|ami)|spreken|rozmawiac|porozmawiac|połacz\p{L}*|konus\p{L}*|gorus\p{L}*|bagla\p{L}*|soita\p{L}*|zavola\p{L}*|zavole\p{L}*|hivd|hivja|suna|pozovi|nazovi|позвон\p{L}*|набери\p{L}*|подзвон\p{L}*|зателефон\p{L}*|اتصل)$|電話|电话|呼叫/u;
/** What may stand between the two: "ruf bitte mal den Thomas an", "liga para o Thomas", "Thomas gestern angerufen". */
const LINKS = new Set(['please', 'bitte', 'mal', 'doch', 'nochmal', 'jetzt', 'now', 'heute', 'gestern', 'morgen', 'the', 'den', 'der', 'die', 'our', 'my', 'mein', 'meinen', 'unser', 'unseren', 'ich', 'er', 'sie', 'es', 'to', 'a', 'al', 'o', 'ao', 'do', 'la', 'el', 'le', 'il', 'para', 'pour', 'ı', 'i']);
/** What may stand between a name and the "an" that ends the piece: "Den Thomas bitte an." */
const SOON = new Set(['bitte', 'mal', 'jetzt', 'doch', 'gleich', 'sofort', 'kurz', 'schnell', 'nochmal', 'eben', 'please']);
/** Asking to pass something on. Only the forms of an order: "I said" and "he says" tell of one. */
const TELLS: ReadonlySet<string> = new Set(['tell', 'ask', 'write', 'text', 'send', 'let', 'inform', 'remind', 'sag', 'sage', 'sagen', 'schreib', 'schreibe', 'schreiben', 'frag', 'fragen', 'schick', 'schicke', 'schicken', 'sende', 'richte', 'ausrichten', 'bescheid', 'erinnere',
  'dile', 'diselo', 'digale', 'decir', 'escribe', 'escribele', 'preguntale', 'pregunta', 'avisa', 'avisale', 'manda', 'mandale', 'envia', 'enviale', 'dis', 'dites', 'dire', 'ecris', 'ecrire', 'demande', 'envoie', 'previens', 'digli', 'diglielo', 'dille', 'scrivi', 'chiedi', 'avvisa',
  'diga', 'dizer', 'escreve', 'escreva', 'pergunta', 'pergunte', 'avise', 'mande', 'powiedz', 'napisz', 'zapytaj', 'spytaj', 'wyslij', 'wyślij', 'przekaz', 'zeg', 'vraag', 'schrijf', 'stuur', 'soyle', 'yaz', 'sor']);

/** … and behind an order to ring somebody, where they are no words of a tale: "Call Thomas and say the tiles come on Monday." "Ruf Thomas an und sag:" is also heard as "Ruft Thomas an und sagt:". */
const TELLS_ON = /^(say|sagt|explain|mention|erzahle?|erklare?|cuentale|comentale|explicale|raconte|explique|raccontagli|spiegagli|conta|conte|opowiedz|geef|vertel|meld|anlat)$/;
export const tellsBehind = (said: readonly string[]): boolean => tellsAt(said) >= 0 || said.some((word) => TELLS_ON.test(word));

/** Where the words ask to pass something on, or -1. Italian "di" is mostly "of": only "di a Thomas" asks for it. */
export const tellsAt = (said: readonly string[]): number => said.findIndex((word, n) => TELLS.has(word) || (word === 'di' && /^(a|ad|al|alla)$/.test(said[n + 1] ?? '')));

/** The name at `from`, `count` words long, stands there as the one who is rung: "Ruf Thomas an" (also heard as "Uf Thomas an"), "it called Thomas", "Thomas angerufen", and the "Thomas an" that is left of an order – not "Thomas, call me". */
export function rung(said: readonly string[], from: number, count = 1): boolean {
  let before = from - 1, behind = from + count;
  while (before >= 0 && LINKS.has(said[before])) before--;
  while (behind < said.length && LINKS.has(said[behind])) behind++;
  const verb = said[before] ?? '';
  return RINGING.test(verb) || COL.test(said[from - 1] ?? '') || (RUF.test(verb) && said.includes('an', from + count)) || (said.at(-1) === 'an' && from + count < said.length && said.slice(from + count, -1).every((word) => SOON.has(word))) || RUNG.test(said[behind] ?? '');
}

/** A word that only rings somebody, as an order or told. */
export const calling = (word: string): boolean => [RINGING, RUNG, COL, RUF].some((like) => like.test(word));

/** They are to ring him, not he them: "Thomas, ruf mich bitte an.", "Call me, Thomas." rang Thomas, and no model was asked. */
export const ringsMe = (said: readonly string[]): boolean => said.some((word, n) => calling(word)
  && (/^(me|mich|us|uns)$/.test(said.slice(n + 1).find((next) => !SOON.has(next)) ?? '') || (/^(mich|uns)$/.test(said[n - 1] ?? '') && said[n - 2] !== 'fur')));

/** "Thomas ruft an.", "Thomas called.", "Thomas will call." – not "Thomas will ich anrufen." */
const HE_RINGS = /^(ruft|rief|calls|called|rings|rang|phone[sd]|is calling|(will|would|can|could|wants|wanted|should|might|kann|konnte|mochte|wollte|soll|sollte|wird) (?!(.* )?(ich|i|we|wir|du|you)\b)(.* )?(call|ring|phone|anrufen))\b/;
/** "Will Thomas call?" */
const WILL_HE = /(^| )(will|would|can|could|does|did|should|kann|soll|sollte|wird)$/;
/** The name at `from` is said to ring somebody, and nobody is asked to ring him: that rang Thomas (review of 24.12.2026). "Ruft Thomas an." is an order that was heard so, with a question mark it is none. */
export function theyRing(piece: string, from: number, count = 1): boolean {
  const said = plain(piece), before = said.slice(0, from).join(' '), behind = said.slice(from + count).join(' ');
  if (said.filter(calling).length !== 1) return false;
  return HE_RINGS.test(behind) || (WILL_HE.test(before) && /^(call|ring|phone|anrufen)\b/.test(behind)) || (/(^| )ruft$/.test(before) && /^an\b/.test(behind) && /\?\s*$/.test(piece));
}

/** An order not to ring them: "Don't call Thomas.", "Ruf Thomas bitte nicht an." – not "Don't forget to call Thomas.", nor "Why don't you call Thomas?" */
const NOT_RUNG = /(^| )((t|not|never) (call|ring|phone|dial)|(nicht?|nie|niemals) (\p{L}+ ){0,2}(an|anrufen)$|non chiamare|n appelle pas|no llames|nie dzwon)( |$)/u;
export const notRung = (piece: string): boolean => NOT_RUNG.test(plain(piece).join(' ')) && !/\b(forget|vergiss|why|warum|wieso)\b|\?\s*$/i.test(piece);

/** A piece that ends with who says something, and to whom: "She said to me.", "Gestern habe ich dem Handy gesagt." – not "Clara said yes." */
const SAYS = /(^| )((?<=\b(heard|hear) (\p{L}+ ){1,3})(say|tell|shout|yell)(ing)?|sagen (gehort|horen)|said|says|told|tells|wrote|escribio|shouted|yelled|asked|gesagt|gemeint|sagte?|meinte?|fragte|dij[oe]|dice|(a|ai|ont) dit|detto|powiedzia[lł]\p{L}*|mowi\p{L}*|soyledi\p{L}*|dedi\p{L}*|zei|zegt|gezegd|disse|falou)( (to|zu|al?|au|alla|do|tegen|ao|para|the|my|our)( \p{L}+){1,2}| (me|us|him|her|them|mir|uns|ihm|ihr|er|sie)|(?<=(sagt|meint)e?) (er|sie|(der|die|das|mein\p{L}*) \p{L}+)( (zu )?(mir|uns|ihm|ihr))?)?$/u;
/** When or how often gives no words of its own: "Me escribió ayer.", "She said it twice." can still introduce a quote. */
const SAID_WHEN = / (dann|then|darauf|daraufhin|entonces|puis|alors|poi|potem|sonra|toen|ayer|yesterday|hier|(it )?(once|twice|again|three times))$/u;
/** … said to the phone itself, or a way of speaking: "I told you, call Thomas.", "Wie gesagt, ruf Thomas an.", "I said, call Thomas!" */
const SAYS_NOW = /\b(you|dir|euch|te|ti|t|ci|sana|as|like|wie|(?<!\b(er|sie|hat|he|she|has) )(schon|doch|already)|kurz|besser|anders|ehrlich|nothing|nobody|no one|nichts|niemand|nada|nadie|rien|niente|nessuno) |\b(ja|nein) (gesagt|gemeint)$|^(i( just)? said|ich sagte|(ich )?habe?( ich)? gesagt)$/u;
/** A piece that says who said it, and what comes next is told: "She said to me." – not a question, nor "Nobody told me." */
export function saysSo(piece: string): boolean {
  const words = plain(piece).join(' ');
  return SAYS.test(words.replace(SAID_WHEN, '')) && !SAYS_NOW.test(words) && !/\?\s*$/.test(piece);
}
/** The words of a piece ahead of its order are who said it, with no mark between the two: "She said call Thomas and tell him …" went to him as a message (24.12.2026). */
export function saidFirst(said: readonly string[]): boolean {
  const at = said.findIndex((word) => calling(word) || TELLS.has(word));
  return at > 0 && saysSo(said.slice(0, at).join(' ').replace(/ (please|bitte)$/, ''));
}
/** "Sag Thomas nichts von der Feier." was written to him: they are to hear nothing. Not "Tell Thomas nothing works." */
const NOTHING = /^(nichts|nix|nothing|nada|rien|niente|nic|niets)( (von|vom|davon|daruber|uber|about|of|de|del|du|di|sobre|sur|su|van|over|o|yet|noch)\b|$)/;
/** … and ahead of the name: "Ne dis rien à Thomas.", "Sag nichts zu Thomas." */
const NOTHING_TO = /(^| )(nichts|nix|nothing|nada|rien|niente|nulla|nic|niets)( (to|zu|zum|a|al|au|ao|do|para|tegen|dem|the)){0,2}$/;
/** What stands ahead of a name and behind it says that they are told nothing. */
export const nothing = (ahead: readonly string[], behind: readonly string[]): boolean => NOTHING_TO.test(ahead.join(' ')) || NOTHING.test(behind.filter((word) => !SOON.has(word)).join(' '));
/** Somebody who rang, in the past: "Gestern habe ich Thomas angerufen". In English only with more of the tale, because a recognizer writes "I called Thomas" for an order too. */
export const RANG = /\b(yesterday|earlier|ago|last|already|this morning)\b.* (called|phoned|rang)\b|\b(called|phoned|rang) .*\b(yesterday|earlier|ago|last|already|this morning|told|said|asked)\b|\b(hab|habe|hat|haben|hatten?) .*angerufen\b|\brief (ich|er|sie|wir|es)\b/u;
/** Another time than now, right beside the name: "Call Thomas at nine.", "Ruf Thomas morgen an." – not "Call Thomas about the tiles for tomorrow.", nor "as soon as you can" … */
const HOUR = '(\\d+|half|halb|noon|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eins?|zwei|drei|vier|funf|sechs|sieben|acht|neun|zehn|elf|zwolf)';
const SPAN = '(sec(ond)?s?|sekunden?|min(ute)?[sn]?|moments?|momenten?|momentchen|augenblick\\w*|hours?|(viertel|dreiviertel)?stunden?|days?|tag(en?)?|weeks?|wochen?|months?|monat(en?)?|while|weile|bit)';
const NOT_NOW = '(?!(you (can|could|are ready)|du (kannst|konntest)|((it|its|is|s|es|das|dir|wie|irgendwie) )*(possible|convenient|moglich\\w*|geht|ginge|passt))\\b)';
const LATER = new RegExp(`^(a \\d+|tomorrow|tonight|later|ubermorgen|spater|(heute |morgen )?(abend|nachmittag|mittag)|morgen|nachher|this (evening|afternoon)|(at|um|gegen|around|by) ${HOUR}|in (?!this|diese)(\\w+ ){1,3}${SPAN}|(on|am|next|nachste\\w*) \\w*(day|tag|woche|week|mittwoch)|(as soon as|when|wenn|sobald) ${NOT_NOW}\\w+|after (?!(all|that)( and\\b|$))\\w+|nach (?!moglichkeit)\\w+)\\b`);
/** … and what may stand between the two. */
const AGAIN = /^(back|again|please|bitte|mal|doch|dann|then|zuruck|wieder|nochmal|kurz|eben)$/;
/** The words behind a name, or ahead of it, begin with another time than now. */
export const later = (words: readonly string[]): boolean => LATER.test(words.filter((word) => !AGAIN.test(word)).join(' '));

/** For time checks only, keep a clock together ("9:30") and a trailing time with the order ("Call Thomas, at nine."). */
export function timePieces(text: string): string[] {
  const parts: string[] = [];
  for (const piece of pieces(text.replace(/(?<=\d)[:：](?=\d)/gu, ' '))) {
    if (/,\s*$/.test(parts.at(-1) ?? '') && later(plain(piece))) parts[parts.length - 1] += piece;
    else parts.push(piece);
  }
  return parts;
}

/** Some word asks to ring somebody, to join them or to talk to them, however it is put. */
export const asksToRing = (said: readonly string[]): boolean => said.some((word) => calling(word) || RINGS.has(word) || TALK.has(word) || REACHES.test(word));

export function plain(text: string): string[] {
  return text.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/\p{M}+/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words without what the cut behind "Hey Autark" left of the name ("-k, ich brauche …"). */
export const opened = (words: string): string => words.trim().replace(/^(?:[-–]\s*(?:ck|k|g)(?=[\s.,;:!?-]))?[\s.,;:!?…–-]+/u, '');

/** The bent name is so many words at most; more is no name. */
export const NAME_WORDS = 5;
/** Fewer letters than this, with a request behind them, are only what became of the "hey". */
const NAME_LETTERS = 3;

/** The words without the bent name the model found at their start. A lone "He" or "Er" is none: the name has more to it, and the next word would lose its own. */
export function withoutWakeName(words: string, called = ''): string {
  if (!called || plain(called).length > NAME_WORDS || !words.startsWith(called)) return words;
  const rest = opened(words.slice(called.length));
  return plain(rest).length && plain(called).join('').length < NAME_LETTERS ? words : rest;
}

/** "call" at the start of the words or at the end of the bent name, however it was heard. Not "cool": people say that before a name. */
const CALT = '[ck](?:a|o|oa|au)l(?:l(?:e?d|s|ing)?|[dt]e?)';
const CALT_FIRST = new RegExp(`^\\P{L}*${CALT}[\\s,]+`, 'iu'), CALT_LAST = new RegExp(`(?:^|\\P{L})${CALT}\\P{L}*$`, 'iu');
/** `text` with the "call" that went with the bent name (`called`) or stands right behind it: "Heyaar kalt, Thomas Snow wei klar." was "call Thomas, no, wait, Clara", and Thomas got the rest as a message (28.12.2026). Only a reason to ask back: nobody is rung for it. Without a bent name the words stay: "Clara called, Thomas, she needs the key." */
export const withCall = (text: string, called = ''): string => (!called ? text : CALT_LAST.test(called) ? `call ${withoutWakeName(text, called)}` : text.replace(CALT_FIRST, 'call '));

/** How a word sounds, German or English, roughly: the same for the spellings a recognizer mixes up. */
export function soundOf(word: string): string {
  return plain(word).join('')
    .replace(/sch|sh/g, 's').replace(/ph/g, 'f').replace(/th|dt/g, 't').replace(/ck|c|q/g, 'k').replace(/tz|z/g, 's')
    .replace(/ai|ei|ey|ay/g, 'ai').replace(/ie|ee|y/g, 'i').replace(/v|w/g, 'f').replace(/([aeiou])h/g, '$1').replace(/(\D)\1+/g, '$1'); // "22" is not "2"
}

/** One letter per sound; a, e and o for all vowels, no h: the phone's WakeWord.sound, so both sides forgive the same. */
function coarse(word: string): string {
  return word.replace(/gh(?=t)/g, '').replace(/que?$/, 'k').replace(/sch/g, 's').replace(/ch|ck|qu|[cqgx]/g, 'k').replace(/th|dt|d/g, 't').replace(/ph/g, 'f').replace(/h/g, '')
    .replace(/au|aw|ou|ow|oa|oo|u/g, 'o').replace(/ei|ey|ay|ai|ee|ie|ea(?!r)|[iy]/g, 'e').replace(/(.)\1+/g, '$1');
}

/** A name as a recognizer may have written it ("Tasken", "Tasking" for Taskin); short words only as they stand. */
export const soundsLike = (word: string, name: string): boolean => name.length > 3 && coarse(word).replace(/k$/, '') === coarse(name).replace(/k$/, '');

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

/** A word that may be all that was heard of a name, four sounds or longer: "klar" and "cara" for Clara, and "clear", where only the vowels are off. It leads to a question, never to a call. */
export function nearSound(word: string, name: string): boolean {
  const bones = (one: string): string => coarse(one).replace(/[aeo]/g, '');
  return coarse(name).length > 3 && (soundsOff(word, name) <= 3 || (bones(name).length > 2 && bones(word) === bones(name)));
}

/** Those of the last words, one to END_PARTS of them, that sound most like the end word, and what stands before them. */
function ending(words: string): { heard: string; pieces: string[]; off: number; before: string } | undefined {
  const said = [...words.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
  return said.slice(-END_PARTS).reverse().map((part) => {
    const pieces = plain(words.slice(part.index));
    const heard = pieces.join('');
    return { heard, pieces, off: soundsOff(heard, END), before: unmarked(words.slice(0, part.index)) };
  }).sort((a, b) => a.off - b.off)[0];
}

const unmarked = (words: string): string => words.replace(/[\s.,;:!?…–-]+$/u, '').trim();

/** The request without tries at the end word that were misheard before it: a sentence of its own that sounds near it ("… paid. Vision komplette. Mission complete."). */
function request(before: string): string {
  const sentence = lastSentence(before);
  const tried = ending(sentence.last);
  return tried && !tried.before && tried.pieces.length <= HALVES.length && tried.off <= END_NEAR ? request(unmarked(sentence.before)) : before;
}

/**
 * The last thing said is the end word: what was said before it ('': nothing yet), else undefined. Bent, it still begins with its
 * m and is both its words, or one ("session complete", "the meeting complete" may be part of the request), and it is no chat's
 * name in `names`.
 */
export function ended(words: string, names: readonly string[] = []): string | undefined {
  const end = ending(words);
  if (!end || end.off > END_SURE) return undefined;
  const both = end.pieces.length === HALVES.length && HALVES.every((half, at) => soundsOff(end.pieces[at], half.word) <= half.sure);
  const bent = /^[mn]/.test(end.heard) && (both || end.pieces.length === 1) && !names.some((name) => soundOf(name) === soundOf(end.heard));
  return end.heard === END || bent ? request(end.before) : undefined;
}

/** What stands before last words that only sound like the end word: a reason to ask the model, no more. */
export function nearlyEnded(words: string): string | undefined {
  const end = ending(words);
  return end && end.off <= END_NEAR && end.before ? request(end.before) || undefined : undefined;
}

/** A thought to keep, asked for right after "Hey Autark" ("notiere dir …", "schreib dir auf, dass …", "remind me …"; "notiert ihr" is how a recognizer bends it). */
const NOTE = /^(n[aou]t+i*e*r(e|en|t|st)?|notiz|merk[et]? (dir|ihr|mir)|schreib[et]? ((dir|ihr|mir|das|es|bitte|mal|doch) )*auf|schreib[et]? (dir|ihr|mir)(?= .+ auf$)|(mach[et]?|nimm|neue) ((dir|ihr|mir|bitte|mal|eine) )*notiz|erinner(e|st|t)? mich|note|(make|take) a note|write ((this|that|it) )?down|remember (that|to)|remind me)\b/;
const POLITE = /^((bitte|kannst|du|dir|mir|das|please|can|could|you) )+/;
/** Words that are not the thought yet: "notiere dir das …" goes on. */
const NO_THOUGHT = new Set([...FILLER, 'dir', 'ihr', 'mir', 'mal', 'dass', 'es', 'folgendes', 'that', 'this', 'it', 'down', 'of', 'dran', 'daran', 'following']);

/** The words ask to note something and say what: they need no end word, a quiet moment ends them (SpokenTurn.NOTE_MS). */
export function notes(words: string): boolean {
  const said = plain(words).join(' ').replace(POLITE, '');
  const asks = NOTE.exec(said);
  return !!asks && said.slice(asks[0].length).split(' ').some((word) => word && !NO_THOUGHT.has(word));
}

/** "Moonwalk" as recognizers write it, in one word or two ("Moonwork", "Moon walk"). */
const MOONWALK = /^(moon|mun|muhn|mond)(walk|work|wok|werk|wolk)s?$/;
/** Even a doubtful use of the name is not an order to post a draft into the open chat. */
export const mentionsMoonwalk = (words: readonly string[]): boolean =>
  words.some((word, i) => MOONWALK.test(word) || MOONWALK.test(word + (words[i + 1] ?? '')));

/** What may stand ahead of it at the start, and behind it at the end: "Okay, bitte Moonwalk, …", "… Moonwalk, please". */
const AROUND_MOONWALK = new Set(['hey', 'autark', 'ok', 'okay', 'please', 'bitte', 'mal', 'so', 'und', 'and', 'dann', 'then', 'jetzt', 'now', 'use', 'nutz', 'nutze', 'benutz', 'benutze', 'nimm', 'mit', 'with']);
/** Right ahead of it at the end these make it what the words are about: "Write a post about Moonwalk." – not "… with Moonwalk". */
const ABOUT = new Set(['about', 'uber', 'of', 'von', 'vom', 'for', 'fur', 'to', 'zum', 'the', 'a', 'den', 'der', 'dem', 'die', 'ein', 'einen', 'is', 'ist', 'called', 'named', 'heisst', 'namens',
  'google', 'googel', 'googeln', 'search', 'find', 'explain', 'describe', 'define', 'translate', 'open', 'show', 'nach', 'such', 'suche', 'finde', 'erklar', 'erklare', 'beschreib', 'beschreibe', 'offne', 'zeig', 'zeige', 'mir']);

/**
 * The words name Moonwalk as the way to do it, first or last ("Moonwalk, bitte geh da und da hin", "ich bitte
 * klick da hin Moonwalk"), and say what to do. Only a reason: that they are something to do says the reading (spoken-command.ts).
 */
export function moonwalk(words: string): boolean {
  return !!moonwalkJob(words);
}

/** Opening it is all these say. */
const OPENS = new Set(['start', 'starte', 'open', 'offne', 'launch']);
/** Nothing but the name ("Moonwalk, please", "Start Moonwalk"): the phone opens its session and hears the job there. */
export function bareMoonwalk(words: string): boolean {
  const rest = plain(words).filter((word) => !AROUND_MOONWALK.has(word) && !OPENS.has(word));
  return rest.length > 0 && rest.length <= 2 && MOONWALK.test(rest.join(''));
}

/** Slice the original, not the normalized words: keep case, accents, prices and punctuation in the job. */
export function moonwalkJob(words: string): string | undefined {
  const tokens = [...words.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)];
  const said = plain(words);
  const original = said.length;
  while (AROUND_MOONWALK.has(said[0])) said.shift();
  const start = original - said.length;
  while (AROUND_MOONWALK.has(said.at(-1) ?? '')) said.pop();
  const names = (from: number, count: number) => from >= 0 && MOONWALK.test(said.slice(from, from + count).join(''));
  const deed = (rest: readonly string[]) => rest.some((word) => !FILLER.has(word));
  for (const count of [1, 2]) {
    if (names(0, count) && deed(said.slice(count))) {
      const token = tokens[start + count - 1]!;
      return opened(words.slice(token.index + token[0].length));
    }
    const at = said.length - count;
    if (names(at, count)) {
      const before = said.slice(0, at);
      while (AROUND_MOONWALK.has(before.at(-1) ?? '') && !['with', 'mit'].includes(before.at(-1)!)) before.pop();
      const last = before.at(-1) ?? '';
      // "Look up Moonwalk" names the topic, "scroll up, Moonwalk" the tool. Likewise "zu" in "mach es zu".
      if (last === 'up' && before.at(-2) === 'look') return;
      if (last === 'zu' && !before.some((word) => /^(mach|mache|machst|machen|klapp|klappe)$/.test(word))) return;
      if (last === 'on' && !before.some((word) => /^(turn|switch)$/.test(word))) return;
      if (!ABOUT.has(last) && deed(before)) {
        const tool = start + at - Number(['with', 'mit', 'use', 'nutze', 'benutze'].includes(said[at - 1] ?? ''));
        return words.slice(0, tokens[tool]!.index).replace(/[\s.,;:!?…–-]+$/u, '');
      }
    }
  }
  return undefined;
}

/** The words cut at every mark a recognizer wrote, each piece as it stands: joined, they are the words again. */
export const pieces = (words: string): string[] => words.match(/[^.!?…,;:\n]+[.!?…,;:\s]*/gu) ?? [words];

/** What is said ahead of a "no" that takes something back: "ach nein", "wait, no". */
export const AH = /^(a+h*|ach|a?h+m*|eh|oh|uh|u+m|na|well|sorry|und|and|aber|but|oder|or|wait|warte|moment)$/;
/** … ahead of one of another language: "En fait non.", "Jednak nie.", "Mejor no." */
const AH_ABROAD = /^(en|fait|mais|enfin|ben|euh|mejor|pero|anzi|meglio|melhor|afinal|jednak|lepiej|albo|actually|toch|liever|хотя|а|ои|ну)$/;
/** A "no" of another language. */
export const NO_ABROAD = /^(non|nie|nao|niet|nej|hay[iı]r|нет|ні)$/;
/** Words that give up what was said before them, when nothing else stands in their piece – not "Forget the tiles.", nor "Lass es klingeln." */
const LETS_BE = new RegExp(`^((an|bitte|please|a?h+m*|u+m|ok|okay|actually|oh|ah|och|ach|well|sorry|wait|warte|moment|no|nein|nee?|non|nie|doch|just|einfach|and|und|but|aber|or|oder|na) )*(${[
  '(forget|scratch|skip|drop|cancel|leave)( about)? (it|that)', 'never ?mind( (it|that))?', '(don t|do not)( (do (it|that)|bother|call( (him|her|them))?))?', '(cancel|forget) (the|that|this) call',
  'vergiss (es|das)', 'lass(t|en wir)?( (es|das|mal|lieber|einfach|gut|sein|bleiben|stecken))+', '((doch|lieber|besser) )+nicht', '(das )?hat sich (schon )?erledigt',
  'laisse[sz]? tomber', 'oublie[sz]? (ca|cela)', 'non merci', 'annule[sz]?( (ca|tout))?', 'olvidal[oa]', 'dejal[oa]', 'lascia(mo)? (stare|perdere)', 'meglio di no', 'deixa( (pra|para) la)?',
  'esquece( isso)?', 'zostaw( to)?', 'niewazne', 'nie dzwon', 'laat maar', 'vergeet het', 'gl[eo]m det', 'bos ?ver', 'vazgec(tim)?', 'annulla', 'cancela', 'nej tack', 'nicht anrufen', 'не (надо|нужно)', 'забудь', 'отмена',
].join('|')})( (bitte|please|doch|lieber|then|dann|now|jetzt|wieder|einfach))*$`, 'u');
/**
 * A piece gives up what was said before it: "Actually, forget it.", or a "no" of another language that stands alone, because the same word also
 * begins "Nie ma pośpiechu." With a question mark that "no" only asks for a nod: "Appelle Thomas, non ?"
 */
export function givenUp(piece: string, said = plain(piece)): boolean {
  const ahead = said.some((word) => AH_ABROAD.test(word));
  const no = (word: string) => NO_ABROAD.test(word) || (ahead && word === 'no');
  return LETS_BE.test(said.join(' ')) || (said.some(no) && said.every((word) => no(word) || AH.test(word) || AH_ABROAD.test(word)) && !/\?\s*$/.test(piece));
}

/** A remark behind an order to call that asks for nothing and says nothing against it: "There is no hurry.", "Der wartet schon." A noun is written large, so "Die Fliesen
 * bestellen." is none. "No, it's fine." and "Das kann warten." let it be. */
const ASIDE = /^(?:(?:there|it|this|that|he|she|they)(?:['’](?:s|re)| (?:is|are|has|knows|expects|wants|needs|waits))|no (?:rush|hurry)|(?:es|er|sie|der|die|das) (?:(?!(?:mit|seit) )\p{Ll}+t|weiß|will|kann|soll|muss)|keine Eile|eilt nicht)(?!\p{L})/u;
const AGAINST = /(?<!\p{L})(?:wrong|falsch|enough|reicht|passt|gut|egal|fine|ok(?:ay)?|all ?right|wait|warten|(?:not|nicht)(?! (?:so )?(?:urgent|eilig|dringend))(?<![Ee]ilt nicht))(?!\p{L})/u;
export const aside = (piece = ''): boolean => { const said = piece.trim(); return ASIDE.test(said.charAt(0).toLowerCase() + said.slice(1)) && !AGAINST.test(said); };
/** An aside that even behind a "No," speaks for the call. "No, there is no hurry." and "No, she is asleep." speak against it. */
export const reasonToCall = (piece = ''): boolean => aside(piece) && /(?<!\p{L})(?:wait(?:ing|s)|expect(?:s|ing)|(?:er)?wartet|geht um|about(?! to)|eilt(?! nicht)|(?<!(?:not|nicht) (?:so )?)(?:urgent|dringend))(?!\p{L})/u.test(piece);

/** Judge an order without a pure cancellation. With anything else beside it, keep the whole draft (undefined):
 * Even "Buy milk." matters, whether it comes before the call or after "No, never mind." */
export function orderForDraft(own: readonly string[], from: number, kept: string): string[] | undefined {
  const order = own.slice(from);
  const [first, ...tail] = order;
  // "No, rather Hanna." still belongs to the order: let saysMore judge the correction. "No. Buy milk." starts a new thought.
  const no = (piece: string) => /^(no|nein|nee)$/.test(plain(piece).filter((word) => !AH.test(word)).join(' '));
  const drop = tail.some((piece) => givenUp(piece) || (no(piece) && /[.!?…\n]\s*$/u.test(piece)));
  if (!drop && !tail.some(no)) return plain(order.join(''));
  const aside = (word: string) => AH.test(word) || AH_ABROAD.test(word) || /^(actually|ok|okay|no|nein|nee?)$/.test(word);
  const before = own.slice(0, from).join('').trim();
  if (!kept.startsWith(before) && plain(before).some((word) => !aside(word) && !FILLER.has(word))) return undefined;
  if (!drop) {
    // Even two words can be a new note ("No, buy milk."). Allow one unclear name after a pause or a correction.
    const rest = tail.slice(tail.findIndex(no) + 1).flatMap(plain);
    return rest.filter((word) => !aside(word) && !FILLER.has(word) && !/^(way|rather|lieber|instead|mean|meant|meine|meinte)$/.test(word)).length > 1 ? undefined : plain(order.join(''));
  }
  return tail.every((piece) => givenUp(piece) || plain(piece).every(aside)) ? plain(first) : undefined;
}

/** The words up to the last sentence, and that sentence. */
export function lastSentence(words: string): { before: string; last: string } {
  const at = Math.max(0, words.search(/[^.!?…\n]+[.!?…\s]*$/u));
  return { before: words.slice(0, at).trim(), last: words.slice(at).trim() };
}

/**
 * The last thing said is a stop word and nothing else, also said twice ("Stopp Stopp"). One that only sounds like it ("Abwischen.", "Stoff.") counts when it is all
 * that was said and stands in no chat's name (`names`). Behind a comma it stops a command ("Call Thomas, stop"); in a longer
 * dictation it belongs to its sentence ("… and if it fails, stop"), and nothing dictated is dropped for it. Only these words
 * themselves drop a longer dictation: what the model takes for a stop there stays a draft on the phone.
 */
export function stops(words: string, names: readonly string[] = []): boolean {
  const said = words.replace(/[\s.!?…,;]+(bitte|please)[\s.!?…]*$/iu, '');
  const last = plain(said.split(/[.!?…,;]+/u).filter((part) => part.trim()).at(-1) ?? '');
  if (!last.length) return false;
  const all = plain(said).length;
  if (all === 1 && !STOP.has(last[0]) && STOP_LIKE.test(last[0])) return !names.some((name) => plain(name).includes(last[0]));
  return last.every((word) => STOP.has(word)) && (all <= COMMAND_WORDS || plain(lastSentence(said).last).length <= STOP_WORDS);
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
