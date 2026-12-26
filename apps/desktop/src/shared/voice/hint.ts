// 25.11.2026 (owner: "Muster Werkstatt" stood in dictated messages he never said – the name of a found plan login):
// what a recognizer is given as a hint – the learned words, the chat's last agent message, the text heard before –
// never carries an account's address or name. A recognizer writes a hint it finds no speech for (the pause before Stop),
// and an agent's chat line about found logins ("werkstattmuster@example.com is a Claude Code login") or a learned word taken
// from it would hand it one. Only names of people, agents and the company's own vocabulary are meant to go there.
// 08.12.2026 (owner: "altes Problem … der Account-Name gerät da rein", a dictation and a call line that were only
// "Muster Lernraum."): ChatGPT's own transcription – the plan's dictation endpoint and the plan's live voice – writes
// the plan login's own name for a take without speech. We give that endpoint no hint, so nothing above can stop it: a
// transcript whose words only spell an account term, in any order ("Muster Lernraum" for lernraummuster@…),
// counts as no speech (isOnlyAccountName) wherever a transcript arrives.
// 26.12.2026 (owner: "these two words before this sentence … that is the profile name"): the same endpoint also sets the name
// before or after words that were really said, for a pause (withoutAccountFill, per request; on the phone AccountFill.java).
// Owns: taking addresses and the given account terms out of a hint text, the account terms of a list of accounts,
// telling a transcript that is only an account's name, and taking that name off the ends of a hearing. Never: reads accounts itself or decides who is allowed in a hint beyond that.

const ADDRESS = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/** A shorter local part or label would take ordinary words out of a hint. */
const MIN_TERM = 4;

/** What names an account on a screen: its address, the address's name part and its label. */
export function accountTerms(accounts: ReadonlyArray<{ label?: string; email?: string }>): string[] {
  const out = new Set<string>();
  for (const account of accounts) {
    const email = account.email?.trim().toLowerCase();
    if (email) {
      out.add(email);
      const local = email.split('@')[0] ?? '';
      if (local.length >= MIN_TERM) out.add(local);
    }
    const label = account.label?.trim().toLowerCase();
    if (label && label.length >= MIN_TERM) out.add(label);
  }
  return [...out];
}

const escape = (term: string): string => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A term as a whole word or phrase, any case: never inside a longer word. */
const termPattern = (term: string, flags: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, flags);

/**
 * The text without e-mail addresses and without the given account terms (any case), spaces closed up. The longest
 * term goes first: "Nora Feld" leaves no "Feld" behind when the login's own name part "nora" is a term too.
 */
export function withoutAccounts(text: string, terms: readonly string[] = []): string {
  let out = text.replace(ADDRESS, ' ');
  for (const term of [...terms].sort((a, b) => b.length - a.length)) if (term.length >= MIN_TERM) out = out.replace(termPattern(term, 'giu'), ' ');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim();
}

/** A name of more words than this is no account's name a recognizer made up – a real sentence. */
const NAME_WORDS = 4;

/** Letters and digits only, lower case, without accents ("Muster Lernraum." → ["muster", "lernraum"]). */
function nameWords(text: string): string[] {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Every order of `words` (at most NAME_WORDS of them: 24 orders). */
function orders(words: readonly string[]): string[][] {
  if (words.length <= 1) return [[...words]];
  return words.flatMap((word, at) => orders([...words.slice(0, at), ...words.slice(at + 1)]).map((rest) => [word, ...rest]));
}

/**
 * True when a transcript is nothing but an account term: its words, in some order and without spaces or punctuation,
 * spell one term exactly ("Muster Lernraum." and "lernraum muster" for lernraummuster, "Codex." for a login
 * labelled Codex). A recognizer writes that for a take without speech (08.12.2026), so the take counts as silent.
 */
export function isOnlyAccountName(text: string, terms: readonly string[] = []): boolean {
  const words = nameWords(text);
  if (!words.length || words.length > NAME_WORDS) return false;
  const length = words.reduce((sum, word) => sum + word.length, 0);
  const keys = terms.map((term) => nameWords(term).join('')).filter((key) => key.length >= MIN_TERM && key.length === length);
  if (!keys.length) return false;
  return orders(words).some((order) => keys.includes(order.join('')));
}

/** A sentence with its closing marks and the space after it, or the rest of a line. */
const SENTENCE = /[^\n]*?(?:[.!?…](?=\s|$)|(?=\n)|$)\s*/gu;
/** A title or an initial before a full stop ("Dr.", "J."): no sentence ends there. */
const ABBREVIATION = /(?<!\p{L})(?:\p{Lu}|Dr|Mag|Prof|Ing|Dipl|DI|Hr|Fr|Mr|Mrs|Ms|St)\.\s*$/u;
/** Words that are over: a name after them on an open line ("My name is:", a greeting and a comma) was meant. */
const ENDED = /[.!?…]\s*$/u;

/** The terms a fill is made of: the addresses only. Labels are product names ("Claude Code", "Codex 2"), which people say. */
export const fillTerms = (accounts: ReadonlyArray<{ email?: string }>): string[] => accountTerms(accounts.map(({ email }) => ({ email })));

/**
 * One hearing without the login's name the plan's dictation wrote for a pause before or after the words
 * ("Muster Lernraum. Und diese …", 26.12.2026): only a first or last sentence that is nothing but a name of two or
 * more words goes. A name inside a sentence, as a question or between other sentences stays. Nothing to take out: the
 * text unchanged.
 */
export function withoutAccountFill(text: string, terms: readonly string[] = []): string {
  const parts = text.match(SENTENCE)?.filter(Boolean) ?? [];
  const fill = (part: string): boolean => nameWords(part).length >= 2 && !/[?!]\s*$/.test(part) && isOnlyAccountName(part, terms);
  let from = 0;
  let to = parts.length;
  while (from < to && fill(parts[from]!)) from++;
  while (to > from && fill(parts[to - 1]!) && ENDED.test(parts[to - 2] ?? '') && !ABBREVIATION.test(parts[to - 2]!)) to--;
  return from === 0 && to === parts.length ? text : parts.slice(from, to).join('').trim();
}

/** True when a learned word is an address or holds an account term as a whole word ("Project Nora Feld"): it stays out of a hint. */
export function isAccountWord(word: string, terms: readonly string[] = []): boolean {
  if (word.includes('@')) return true;
  const lower = word.trim().toLowerCase();
  return terms.some((term) => term === lower || (term.length >= MIN_TERM && termPattern(term, 'iu').test(lower)));
}
