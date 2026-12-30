// A step prepared for a page nobody has seen yet: it names its thing instead of giving a number (`> "Reply"`), and runs the
// moment the page stands there, without another question to the worker.
// It runs only when exactly one thing of that page is meant, and never when it could pay, send, delete or agree to something:
// that press is the worker's, with the page in front of it. A step held back in vain costs one question, so doubt holds it back.
// Owns: which thing a prepared step means, and whether it may run by itself. Never: looks, waits or presses (job.ts).

import { classifyBrowserCommit } from '../browser/commit-classify.ts';
import { digitOn } from './pad.ts';
import type { MoonPage } from './types.ts';
import { bare } from './words.ts';
import type { MoonLine } from './words.ts';

/** Whole words, Unicode-aware. */
const word = (...lists: string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${lists.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** What takes something away, sends it off, costs or agrees – beyond the send, post and pay words of commit-classify.ts, which
 *  asks a person and so stays narrow. Here a word too many only costs a question. */
const FINAL = word(
  'delete|remove|discard|clear|erase|reset|uninstall|trash|bin|empty|archive|unsubscribe|unfollow|block|report|leave|end|stop|decline|reject|cancel|sign out|log ?out',
  'send|submit|post|publish|share|forward|call|dial|pay|buy|order|purchase|checkout|book|donate|transfer|subscribe|upgrade|install|start|join|apply|sign|sell|bid|tip|top up|renew|invite',
  'ok|okay|yes|confirm|agree|accept|allow|approve|authori[sz]e|grant|done|finish|save|overwrite|replace|merge|restore|continue|proceed',
  'löschen|entfernen|verwerfen|leeren|zurücksetzen|deinstallieren|papierkorb|archivieren|abbestellen|entfolgen|blockieren|sperren|melden|verlassen|beenden|stoppen|ablehnen|abbrechen|stornieren|kündigen|abmelden|ausloggen',
  'senden|absenden|abschicken|schicken|verschicken|posten|veröffentlichen|teilen|weiterleiten|anrufen|wählen|zahlen|bezahlen|kaufen|bestellen|buchen|spenden|überweisen|abonnieren|installieren|starten|beitreten|bewerben|unterschreiben|verkaufen|bieten|aufladen|verlängern|einladen|zur kasse',
  'ja|bestätigen|zustimmen|akzeptieren|annehmen|erlauben|zulassen|genehmigen|freigeben|fertig|abschließen|speichern|überschreiben|ersetzen|wiederherstellen|fortfahren|einverstanden',
  'envoyer|publier|partager|appeler|payer|acheter|commander|réserver|supprimer|effacer|retirer|annuler|confirmer|accepter|autoriser|oui|enregistrer|valider',
  'enviar|publicar|compartir|compartilhar|llamar|ligar|pagar|comprar|pedir|reservar|eliminar|borrar|excluir|apagar|quitar|cancelar|confirmar|aceptar|aceitar|permitir|sí|sim|guardar|salvar',
  'invia|inviare|pubblica|condividi|chiama|paga|pagare|acquista|compra|ordina|prenota|elimina|cancella|rimuovi|annulla|conferma|accetta|consenti|sì|salva',
  'verzenden|versturen|plaatsen|delen|bellen|betalen|kopen|bestellen|verwijderen|wissen|annuleren|bevestigen|accepteren|toestaan|opslaan',
  'wyślij|opublikuj|udostępnij|zadzwoń|zapłać|kup|zamów|usuń|anuluj|potwierdź|akceptuj|zezwól|tak|zapisz|gönder|paylaş|ara|öde|satın al|sil|iptal|onayla|kabul et|izin ver|evet|kaydet',
);
const PRICE = /[€$£¥₺]\s?\d|\d\s?(?:[€$£¥₺]|(?:eur|euro|usd|chf|gbp|pln|zł|kr)(?!\p{L}))/iu;
const SEARCH = word('search', 'suche', 'suchen', 'durchsuchen', 'find', 'finden', 'recherch\\p{L}*', 'busca\\p{L}*', 'buscar', 'cerca', 'zoek\\p{L}*', 'szukaj');
/** A name in letters the lists above know nothing about. */
const UNREAD = /(?!\p{Script=Latin})\p{L}/u;

const plain = (text: string): string => bare(text.replace(/[()_]/g, ' '));
const holds = (all: string, part: string): boolean => ` ${all.replace(/[^\p{L}\p{N}]+/gu, ' ')} `.includes(` ${part.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `);
const isField = (page: MoonPage, n: number): boolean => page.kinds[n] === 'field';
const isSearch = (page: MoonPage, n: number): boolean => SEARCH.test(plain(page.what[n] ?? page.names[n] ?? ''));
/** A field holds words of its own: its state shows them in quotes. */
const filled = (page: MoonPage, n: number): boolean => isField(page, n) && /"[^"]|filled/.test(page.state[n] ?? '');

/** The one thing of this page a prepared step means, or in a few words why there is none. */
export function thingFor(page: MoonPage, step: MoonLine): { n: number } | { why: string } {
  const name = plain(step.ahead ?? '');
  if (!name) return { why: 'it names nothing' };
  const all = step.do === 'type' ? page.order.filter((n) => isField(page, n)) : page.order;
  const same = all.filter((n) => plain(page.names[n] ?? '') === name);
  const like = same.length ? same : all.filter((n) => holds(plain(page.what[n] ?? page.names[n] ?? ''), name));
  if (like.length === 1) return { n: like[0] };
  if (like.length) return { why: 'several things here have this name' };
  // Apps call the field for a message by many names. The only field of the page is the one that was meant, unless it searches.
  if (step.do === 'type' && !step.enter && all.length === 1 && !isSearch(page, all[0])) return { n: all[0] };
  return { why: 'nothing here has this name' };
}

/**
 * Why a prepared step does not run by itself on this page, or null. `written`: the fields this job wrote into. Beside one that
 * is still there every button may send it off, whatever it is called and in whatever language. `seen`: the press was chosen with
 * this page in view (a quick press), so a box or a pick that stands on "off" may be set. One that is on stays: a press would undo it.
 */
export function heldBack(page: MoonPage, step: MoonLine, n: number, written: ReadonlySet<number>, seen = false): string | null {
  if (page.ask) return 'the page asks something first';
  if (step.do === 'type') {
    if (filled(page, n)) return 'something stands in this field already';
    return step.enter && !isSearch(page, n) ? 'Enter here may send it off' : null;
  }
  const own = plain(page.names[n] ?? '');
  if (isField(page, n)) return null; // only puts the cursor there
  if (digitOn(page, n) !== null) return 'the keys of a pad go together, with n';
  const kindOf = page.kinds[n] ?? '';
  const sets = seen && /^(?:box|pick)$/.test(kindOf) && page.state[n] === 'off';
  if (seen && /^(?:box|pick)$/.test(kindOf) && page.state[n] === 'on') return 'this stands on already';
  if (!sets && /^(?:box|pick|choice|upload|item|drawing field)$/.test(kindOf)) return 'you have to see how it is set now';
  if (!/\p{L}/u.test(own) || UNREAD.test(own)) return 'you have to see what it does';
  if (!sets && [...written].some((one) => page.order.includes(one) && !isSearch(page, one))) return 'it may send off what was written here';
  return isFinal(page, n, page.what[n]) ? 'nothing takes this press back: look first' : null;
}

/**
 * By its name a press here sends, saves, pays, deletes or agrees: nothing takes it back. `said`: the words that are read, its own
 * name alone unless the caller also gives its row – beside a price a "+" is still a "+", and three burgers need it three times.
 */
export function isFinal(page: MoonPage, n: number, said = page.names[n] ?? ''): boolean {
  if (/^\s*[+＋−–-]\s*$/.test(said)) return false; // it counts; without letters the form around it would make it "unclear"
  const name = plain(said);
  const own = plain(page.names[n] ?? '');
  const kind = classifyBrowserCommit({
    action: 'click', role: 'button', name: own, url: page.url, nearbyText: name,
    inForm: false, formHasText: page.order.some((one) => filled(page, one) && !isSearch(page, one)), formHasPayment: false,
  }).kind;
  return kind !== 'none' || FINAL.test(name) || PRICE.test(name);
}
