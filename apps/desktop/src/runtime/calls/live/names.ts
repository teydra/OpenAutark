// Calls rebuilt (DESIGN 07.12.2026 §5.6, the Gate's hard rule): the person says an agent's name in a call – "Karla, schau
// mal auf Instagram" – and that agent is in, before any model is asked. Speech recognition writes names the way they
// sound ("Karla" for Carla, "Oscar" for Oskar), so a name matches case-insensitively, with one typo (Levenshtein ≤ 1 on
// names of 5+ letters), by sound (a small German/English phonetic key) or, on names of 5+ letters, with one vowel heard
// wrong ("Burris" = Boris). Only the call's own agents are ever matched. Common words never count as a name, and
// "alle / everyone / ihr alle" is its own answer: the person speaks to everyone, nobody new is brought in.
// Owns: the name match. Never: roles, models or the call's state.

/** A name the Gate may hear: the agent's id and its name (and any extra spellings). */
export interface NameEntry { id: string; name: string; aliases?: readonly string[] }

/** Words that address everyone in the call (whole words, case-insensitive). */
const EVERYONE = /\b(alle|allesamt|ihr alle|everyone|everybody|all of you|you all)\b/i;

/** Frequent words a phonetic or one-letter match would mistake for a name (German and English). */
const COMMON = new Set([
  'aber', 'alle', 'also', 'auch', 'bitte', 'dann', 'dass', 'denn', 'doch', 'eine', 'einen', 'eben', 'gerade', 'hallo', 'hier',
  'immer', 'jetzt', 'kann', 'klar', 'klare', 'klaro', 'kurz', 'mach', 'machen', 'mal', 'mehr', 'mein', 'meine', 'nein', 'nicht', 'noch',
  'oder', 'schon', 'sein', 'sind', 'stop', 'stopp', 'super', 'und', 'weil', 'weiter', 'wenn', 'wer', 'wie', 'will', 'wir', 'zum',
  'about', 'also', 'and', 'can', 'clear', 'from', 'have', 'here', 'just', 'like', 'make', 'more', 'need', 'now', 'okay', 'please',
  'that', 'then', 'there', 'this', 'what', 'when', 'will', 'with', 'yes', 'your', 'alias', 'nine', 'mine', 'line', 'mira',
]);

const WORD = /[\p{L}][\p{L}'’-]*/gu;

/** Lower case without accents ("Zoë" → "zoe", "Jürgen" → "jurgen"). */
export function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Levenshtein distance, stopped early once it exceeds `max`. */
export function distance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      current.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    previous = current;
  }
  return previous[b.length];
}

/**
 * A sound key for German and English names: letters that sound alike fold together (c/k/q/ck → k, ph/v/w → f, z/tz/ts →
 * s, th → t, ie/y → i, doubled letters once, a silent h after a consonant dropped), vowels kept – so "Karla" = "Carla",
 * "Oscar" = "Oskar", "Filipp" = "Philip", but "Lena" ≠ "Lina".
 */
export function soundKey(word: string): string {
  let s = plain(word).replace(/[^a-z]/g, '');
  s = s.replace(/sch/g, 'S').replace(/ch/g, 'X').replace(/ck/g, 'k').replace(/ph/g, 'f').replace(/th/g, 't').replace(/tz|ts|z/g, 's')
    .replace(/qu/g, 'kf').replace(/[cq]/g, 'k').replace(/[vw]/g, 'f').replace(/ie|y/g, 'i').replace(/([^aeiou])h/g, '$1').replace(/x/g, 'ks');
  return s.replace(/(.)\1+/g, '$1');
}

/** One word of the utterance matches one name word. */
function sameName(heard: string, name: string): boolean {
  if (heard === name) return true;
  if (COMMON.has(heard)) return false;
  if (name.length >= 5 && heard.length >= 5 && distance(heard, name, 1) <= 1) return true; // shorter: "Paul" is not Greta

  if (name.length < 3) return false;
  const [said, wanted] = [soundKey(heard), soundKey(name)];
  if (said === wanted) return true;
  // one vowel heard wrong: the same first sound and the same consonants, so "Klasse" is never Clara
  return name.length >= 5 && heard.length >= 5 && said[0] === wanted[0] && consonants(said) === consonants(wanted) && distance(said, wanted, 1) <= 1;
}

const consonants = (key: string): string => key.replace(/[aeiou]/g, '');

/**
 * The agents an utterance names, in the order they are said (each once). A name of several words ("Anna Lena") matches
 * on its first word; aliases count as names. Words of 2 letters or fewer never match by typo or sound, only exactly.
 */
export function namedAgents(text: string, entries: readonly NameEntry[]): string[] {
  const words = (text.match(WORD) ?? []).map((word) => plain(word).replace(/['’-]+$/, '').replace(/['’]s$/, ''));
  const out: string[] = [];
  for (const word of words) {
    for (const entry of entries) {
      if (out.includes(entry.id)) continue;
      const names = [entry.name, ...(entry.aliases ?? [])].map((name) => plain(name).split(/\s+/)[0]).filter(Boolean);
      if (names.some((name) => (name.length <= 2 ? word === name : sameName(word, name)))) out.push(entry.id);
    }
  }
  return out;
}

/** The person speaks to everyone ("alle", "everyone"). */
export function addressesEveryone(text: string): boolean {
  return EVERYONE.test(text);
}
