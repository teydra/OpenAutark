// What one Moonwalk job holds of the page in front of it, and the names on it.
// Owns: the page as last read, how a thing on it is called, and whether a line tells of trouble. Never: a press or a decision about one.

import type { MoonLook, MoonPage } from './types.ts';

/** One line of a job's log: names and numbers. */
export type MoonNote = Record<string, unknown>;

/** A page as the job read it. `login`: it asks for a password. */
export interface Read extends MoonLook { login: boolean }

export interface Stand {
  page: MoonPage;
  last: Read;
  /** The sites the job itself names. */
  mine: Set<string>;
}

/** What the page calls a thing, with what it is, and its bare name. */
export const nameOf = (page: MoonPage, n: number | null | undefined): string => (n === null || n === undefined ? '' : page.what[n] ?? String(n));
export const nameOnly = (page: MoonPage, n: number | null | undefined): string => (n === null || n === undefined ? '' : page.names[n] ?? '');

/** Whether a window lies over the page. */
export const inside = (look: MoonLook): boolean => /\nA window lies/.test(look.head);

// ---- did the page take it? ----

/** Whole words, Unicode-aware: \b knows no Ü. */
const word = (...lists: string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${lists.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** A line that says something went wrong, anywhere on a page. */
const TROUBLE = word(
  "errors?|invalid|required|mandatory|wrong|failed|missing|not (?:found|allowed|possible|valid|saved|sent|enough)|insufficient",
  "(?:has|have|was|were|is|are|been|could|did|does|do|would|will)(?: not|n[o']?t) (?:yet )?(?:been |be )?(?:saved|sent|updated|applied|changed|created|deleted|accepted|processed|answer|respond|work|match)",
  "could ?n[o']t|cannot|can't|denied|must (?:be|have|not|contain)|please (?:enter|fill|choose|select|check|correct)|enter a valid",
  'fehler|fehlerhaft|fehlgeschlagen|fehlt|fehlen|ungültige?[rsnm]?|pflichtfeld|erforderlich|darf nicht',
  '(?:muss|müssen) (?:[^ ]+ ){0,8}(?:sein|enthalten|haben|betragen|liegen|werden)',
  'nicht (?:gefunden|möglich|erlaubt|gespeichert|gesendet|übernommen|geändert|gelöscht|genug|genügend|ausreichend)|konnten? nicht|wurden? nicht',
  'bitte (?:geben|wählen|prüfen|füllen|ausfüllen|korrigieren|überprüfen)|time(?:d ?| |-)?out|zeitüberschreitung|keine antwort',
  'bad gateway|403 forbidden|^#* ?forbidden$',
);
/** The same outside a table: in a row "out of stock" is content. */
const SAID = word(
  'try (?:it )?again|unable to|expired|declined|rejected|already (?:exists|taken|in use)|out of stock|unavailable|not available|too (?:long|short|many|large|small|high|low)',
  'existiert bereits|bereits vergeben|abgelehnt|abgelaufen|erneut versuchen|nicht verfügbar|zu (?:lang|kurz|groß|klein|hoch|niedrig)',
);
/** In a row of a table these are content too. */
const IN_ROWS = /(?<![\p{L}])(?:missing|required|mandatory|fehlt|fehlen|erforderlich|insufficient|not enough)(?!\p{L})/giu;

/** Does this line of a page say that something went wrong? In a row of a table words like "out of stock" are content. */
export function isTrouble(line: string): boolean {
  if (/\(!/.test(line)) return true;
  return / \| /.test(line) ? TROUBLE.test(line.replace(IN_ROWS, ' ')) : TROUBLE.test(line) || SAID.test(line);
}
