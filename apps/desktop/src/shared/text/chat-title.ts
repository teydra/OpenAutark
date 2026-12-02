// The title an unnamed chat gets from its first human message (runtime chat/service.ts), without any model:
// task_k9mr7ep1 (Konrad, 02.12.2026; feedback 05881F03-2, Mika: "many chats are called like their first sentence
// or a link, so a topic cannot be found again" – fixed when a new chat carries 2–5 words naming the topic and a URL
// never stays as the title).
// - A message that is a link: the page's title when the caller already knows it (`hints.pageTitle`, nothing is
//   fetched here), else the domain without "www.".
// - Otherwise the first words without filler (articles, "bitte", "kannst du", "please", "can you" …, German and
//   English), links inside the text as their domain, @mentions left out, cut at a word boundary (TITLE_MAX).
// - '' when nothing usable is left (empty, only filler or symbols): the caller keeps the chat untitled.
// Owns: pure string rules. Never: network, models, imports outside src/shared.

/** Longest derived title; it is cut at a word boundary, never inside a word. */
export const TITLE_MAX = 48;

export interface TitleHints {
  /** The page title of a link when it is already known without the network (e.g. a stored preview). */
  pageTitle?: (url: string) => string | undefined;
}

// Lowercased. Words that never name a topic: articles, politeness, request phrasing, pronouns of the ask.
const FILLER = new Set([
  // Deutsch
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'bitte', 'mal', 'doch', 'halt', 'eben', 'kurz', 'gern', 'gerne', 'einfach', 'nochmal', 'danke',
  'hallo', 'hi', 'hey', 'moin', 'servus', 'na', 'ok', 'okay', 'also', 'ja', 'nein',
  'kannst', 'könntest', 'kann', 'könnte', 'könnten', 'würdest', 'würde', 'würden', 'möchte', 'möchten',
  'will', 'willst', 'sollst', 'brauche', 'du', 'sie', 'ihr', 'ich', 'mir', 'mich', 'wir', 'uns', 'es', 'dir', 'dich',
  // English
  'the', 'a', 'an', 'please', 'pls', 'plz', 'can', 'could', 'would', 'you', 'i', 'me', 'we', 'us', 'it',
  'just', 'kindly', 'hello', 'thanks', 'thank', "let's", 'lets', 'want', 'wanna', 'need', "i'd", "i'm", 'like',
]);
/** Joining words: left out only at the start or the end of the title. */
const JOINERS = new Set(['und', 'oder', 'aber', 'and', 'or', 'but', 'to', 'zu', 'for', 'für', 'of', 'von', 'with', 'mit']);

const URL_RE = /^(?:https?:\/\/|www\.)\S+$/i;
const HAS_WORD = /[\p{L}\p{N}]/u;

/** The host of a link without "www." ('' when it is no link). */
export function linkDomain(url: string): string {
  // No URL class here: src/shared builds without DOM or Node types.
  const host = /^(?:https?:\/\/)?(?:[^@/?#\s]*@)?([^/?#:\s]+)/i.exec(url.trim())?.[1] ?? '';
  if (!host.includes('.') || !/^[\p{L}\p{N}.-]+$/u.test(host)) return '';
  return host.replace(/^www\./i, '').toLowerCase();
}

/** Joins words up to `max` characters, never cutting one (a first word longer than `max` is shortened with "…"). */
function joinWithin(words: string[], max: number): string {
  let out = '';
  for (const word of words) {
    const next = out ? `${out} ${word}` : word;
    if (next.length > max) break;
    out = next;
  }
  if (!out && words[0]) out = words[0].slice(0, Math.max(1, max - 1)) + '…';
  return out ? out.charAt(0).toLocaleUpperCase() + out.slice(1) : '';
}

/** A page title as a chat title: the part before a site suffix ("Story | Site", "Story – Site"). */
function fromPageTitle(raw: string, max: number): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  const head = flat.split(/\s[|·–—-]\s/)[0]?.trim() || flat;
  return HAS_WORD.test(head) ? joinWithin(head.split(' '), max) : '';
}

/** A token without the punctuation around it ("(Rechnung)," → "Rechnung"; "0.3.28" stays). */
function bare(token: string): string {
  return token.replace(/^[^\p{L}\p{N}@#]+/u, '').replace(/[^\p{L}\p{N}%€$+]+$/u, '');
}

function titleOfLine(line: string, max: number, hints: TitleHints): string {
  const text = line.replace(/\[([^\]]*)\]\((\S+?)\)/g, (_all, label: string, url: string) => label.trim() || url);
  const tokens = text.split(/\s+/).map((token) => token.replace(/^<|>$/g, '')).filter(Boolean);
  const links = tokens.filter((token) => URL_RE.test(token.replace(/[.,;:!?)]+$/, '')));
  if (links.length && links.length === tokens.length) { // the line is only a link (or links): name the page
    const url = links[0]!.replace(/[.,;:!?)]+$/, '');
    const known = hints.pageTitle?.(url);
    return (known && fromPageTitle(known, max)) || linkDomain(url);
  }
  const words: string[] = [];
  for (const token of tokens) {
    const url = token.replace(/[.,;:!?)]+$/, '');
    if (URL_RE.test(url)) { const domain = linkDomain(url); if (domain && !words.includes(domain)) words.push(domain); continue; }
    const word = bare(token);
    if (!word || word.startsWith('@') || !HAS_WORD.test(word)) continue;
    if (FILLER.has(word.toLocaleLowerCase())) continue;
    words.push(word);
  }
  while (words.length && JOINERS.has(words[0]!.toLocaleLowerCase())) words.shift();
  while (words.length && JOINERS.has(words.at(-1)!.toLocaleLowerCase())) words.pop();
  // Cut, then drop a joiner the cut left dangling at the end ("Rechnungen und" → "Rechnungen").
  const kept = joinWithin(words, max).split(' ');
  while (kept.length > 1 && JOINERS.has(kept.at(-1)!.toLocaleLowerCase())) kept.pop();
  return kept.join(' ');
}

/** The lines of a message a title can come from: fenced blocks left out, markdown markers dropped. */
function textLines(body: string): string[] {
  return body
    .replace(/```[\s\S]*?(```|$)/g, '\n')
    .split(/\r?\n/)
    .map((part) => part.replace(/^\s{0,3}(#{1,6}\s+|[-*+]\s+|>\s?|\d+\.\s+)/, '').replace(/[*_`~]/g, '').trim())
    .filter(Boolean);
}

/** Title for an unnamed chat derived from its first human message; '' when nothing usable is in it. */
export function deriveTitle(body: string, max = TITLE_MAX, hints: TitleHints = {}): string {
  for (const line of textLines(body)) {
    const title = titleOfLine(line, max, hints);
    if (title) return title;
  }
  return '';
}
