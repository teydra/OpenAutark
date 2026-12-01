// 25.11.2026 (owner: "Muster Werkstatt" stood in dictated messages he never said – the name of a found plan login):
// what a recognizer is given as a hint – the learned words, the chat's last agent message, the text heard before –
// never carries an account's address or name. A recognizer writes a hint it finds no speech for (the pause before Stop),
// and an agent's chat line about found logins ("werkstattmuster@example.com is a Claude Code login") or a learned word taken
// from it would hand it one. Only names of people, agents and the company's own vocabulary are meant to go there.
// 01.12.2026: what a recognizer answers can be checked for such a name too (accountNameLetters).
// Owns: taking addresses and the given account terms out of a hint text, the account terms of a list of accounts and
// telling a text that is only an address's name. Never: reads accounts itself or decides who is allowed in a hint
// beyond that.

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

/** The text without e-mail addresses and without the given account terms (any case), spaces closed up. */
export function withoutAccounts(text: string, terms: readonly string[] = []): string {
  let out = text.replace(ADDRESS, ' ');
  for (const term of terms) if (term.length >= MIN_TERM) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'giu'), ' ');
  return out.replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim();
}

/** A shorter name part of an address is an ordinary word. */
const MIN_NAME = 8;
const letters = (text: string): string => text.normalize('NFD').toLowerCase().replace(/[^\p{L}]/gu, '');

/**
 * 01.12.2026: the letters of the name when `text` is nothing but the name part of an account's address – its words, in
 * any order, make up exactly that name (case, accents, spaces, hyphens and digits aside) – else 0.
 * voice/transcribe.ts believes such a line of a call only with clear speech.
 */
export function accountNameLetters(text: string, accounts: ReadonlyArray<{ email?: string }>): number {
  const words = text.split(/\s+/).map(letters).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!words.length) return 0;
  for (const account of accounts) {
    const name = letters(account.email?.split('@')[0] ?? '');
    if (name.length < MIN_NAME || words.reduce((total, word) => total + word.length, 0) !== name.length) continue;
    let rest = name;
    if (words.every((word) => { const at = rest.indexOf(word); if (at >= 0) rest = `${rest.slice(0, at)} ${rest.slice(at + word.length)}`; return at >= 0; })) return name.length;
  }
  return 0;
}

/** True when a learned word is an address or an account term: it stays out of a hint. */
export function isAccountWord(word: string, terms: readonly string[] = []): boolean {
  if (word.includes('@')) return true;
  const lower = word.trim().toLowerCase();
  return terms.some((term) => term === lower);
}
