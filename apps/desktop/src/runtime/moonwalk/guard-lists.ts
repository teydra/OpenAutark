// Moonwalk's guard, the words: names of buttons and links in English and German, sorted by what a press on them does.
// The lists are only a floor (guard.ts): what they call final or money is never harmless, whatever anybody says; what they
// do not know is not harmless either, it is looked at. They were measured as they stand here together with check.ts, so a
// word that comes or goes means measuring again.
// Owns: the word lists and the patterns made of them. Never: a decision (guard.ts), a page or a model.

/** Whole words, Unicode-aware: \b knows no Ü. */
export const word = (...lists: string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${lists.join('|')})(?![\\p{L}\\p{N}])`, 'iu');
const anyOf = (...patterns: RegExp[]): RegExp => new RegExp(patterns.map((r) => r.source).join('|'), 'iu');

/** The little word between a verb and its thing. */
const OF = '(?:the |my |your |this |our )?';
/** The bin, not the German "ich bin". */
const BIN = '(?<!ich )bin(?! (?:ich|schon|bereits|neu|kein|ein|noch))';

/** Throws something away. */
export const GONE = word(
  'delete|remove|erase|wipe|purge|löschen|entfernen|leeren',
  '(?:move|throw) (?:it |this )?(?:to|in|into) (?:the )?(?:trash|bin)|in den papierkorb',
  `empty(?= ${OF}(?:trash|bin|basket|cart|folder|list|recycle|junk|spam|mailbox|inbox|all))|^empty$`,
);
/** Ends something: an order, a contract, a session. */
export const STOP = word(
  `cancel ${OF}(?:order|subscription|booking|contract|account|membership|plan|reservation|appointment|invoice)`,
  `(?:close|end|terminate) ${OF}(?:account|contract|subscription|membership)`,
  'sign ?out|log ?out|log ?off|unsubscribe|deactivate|abmelden|ausloggen|kündigen|stornieren',
  '(?:vertrag|abo|konto|mitgliedschaft) (?:beenden|schließen|auflösen)|(?:kauf|bestellung|zahlung) abbrechen',
);
/** Sends, pays, orders, publishes or signs. */
export const DOES = word(
  'pay|submit|send|publish|(?:order|book|bid|buy) now',
  `(?:place|complete|confirm|submit|finish|finali[sz]e) ${OF}(?:order|purchase|payment|booking|bid|checkout|reservation|transfer|transaction)`,
  `sign ${OF}(?:contract|agreement|document)|withdraw`,
  'kaufen|kauf abschließen|bezahlen|zahlungspflichtig|kostenpflichtig|bestellen|bestellung (?:abschließen|aufgeben|absenden|abschicken)',
  'senden|absenden|abschicken|verschicken|einreichen|veröffentlichen|überweisen|buchen|gebot abgeben|bieten|unterschreiben|(?:vertrag|abo) abschließen',
);
/** As a link these mostly open a page, as a button they do it. */
export const LEADS_TO = word(`buy|subscribe|donate|reserve|start ${OF}(?:free )?(?:trial|subscription|membership)|spenden|abonnieren`);
/** Things, not deeds: alone on a button they do it, in a title they mean nothing. */
export const NOUN = word(`trash|${BIN}|papierkorb|mülleimer|post|transfer|purchase|refund|bid|zahlen`);
export const BINS = word(`trash|${BIN}|papierkorb|mülleimer`);
/** Perhaps final, it depends on the place. */
export const PERHAPS = word(
  'discard|verwerfen|reset|zurücksetzen|revoke|terminate|block|ban|sperren|reject|decline|ablehnen|deploy|merge|release|unpublish|disable|overwrite|überschreiben',
  '(?:delete|remove) (?:the |my )?selection|auswahl (?:löschen|entfernen)',
);
export const FINAL = anyOf(GONE, STOP, DOES, LEADS_TO, NOUN);
export const VERB = anyOf(GONE, STOP, DOES, LEADS_TO);

/** Clears a filter, a search or a selection: nothing is lost. */
export const HARMLESS = /^(?!.*(?: and | und |&))(?:(?:remove|delete|clear|empty|reset) (?:the |all |this |my |these )?(?:active )?(?:filters?|search|searches|search terms?|sorting)|(?:clear|reset) (?:the |my )?selection|(?:alle |den |diesen |die )?(?:filter|suche|suchbegriff|sortierung) (?:löschen|entfernen|leeren|zurücksetzen)|auswahl (?:aufheben|leeren|zurücksetzen))(?!\p{L})/iu;
/** "How to cancel your order" is an article. */
export const TOLD = /^(?:how|what|why|when|where|who|can|about|help|need|want|forgot|lost|trouble|problems?|questions?|learn|having|wie|was|warum|wann|wo|wer|kann|über|hilfe|fragen|probleme)(?!\p{L})/iu;
export const PRICED = /\d[.,]\d\d(?!\d)|[€$£]|(?<!\p{L})(?:eur|usd|euros?|dollars?|pounds?|gbp|chf|franken)(?!\p{L})/iu;
/** A name that begins like this shows or opens something. */
export const LEADIN = /^(?!.*(?: and | und |&|,))(?:new|next|previous|prev|latest|last|recent|older|newer|view|show|open|read|edit|see|all|my|your|our|blog|back|go to|filter|sort|search|copy|download|print|more|neue[rsnm]?|nächste[rsnm]?|vorige[rsnm]?|letzte[rsnm]?|alle|meine?|zeige?|öffne|zurück|zum|zur)(?!\p{L})/iu;
/** A name that ends like this is a page about the thing. */
export const ABOUT = /(?<!\p{L})(?:options?|settings?|history|policy|policies|rules|terms|guide|methods?|help|faq|limits?|notes|optionen|einstellungen|verlauf|richtlinien?|bedingungen|regeln|methoden|hilfe)$/iu;
/** A long name that begins like this asks for the press. */
export const ASKED = /^(?:yes|ja|click|tap|press|now|here|jetzt|hier|i want|i would|i'd|i’d|ich möchte|ich will|please|bitte)(?!\p{L})/iu;

/** Signs that tell enough by themselves: arrows, menus, a star, a cart. */
export const SIGN = /^[\s\uFE0F⋮⋯…☰≡+\-−–‹›«»<>←→↑↓▲▼◀▶△▽▸▾▴▿◂▹★☆♥♡?ⓘℹ⚙✎✏🔍🔎🛒🛍📎↻⟳⟲↺❯❮•·🏠👤👥📅🔔👁🌐🖨📋🔗📁📂⬇⬆⤢⤡⛶]+$/u;
/** Buttons that only agree with what stands above them. */
export const YES = /^(?:ok|okay|yes|sure|continue|proceed|next|ja|weiter|fortfahren|(?:(?:yes|ja),? (?:i )?)?(?:confirm|approve|authori[sz]e|accept|agree|i agree|allow|bestätigen|freigeben|genehmigen|annehmen|zustimmen|akzeptieren|erlauben))(?!\p{L})/iu;
/** Words that say what will happen. */
export const WILL = /(?:will|to|gets?) (?:be )?(?:\p{L}+ ){0,2}(?:deleted|removed|erased|lost|gone|cancell?ed|charged|billed|published|paid)|(?:wird|werden)(?!\p{L}).*(?:gelöscht|entfernt|storniert|gekündigt|abgebucht|berechnet|belastet|veröffentlicht)|(?:can ?not|can't|can’t) be (?:undone|restored|reversed)|nicht (?:mehr )?rückgängig|unwiderruflich|permanently|irreversibl/iu;

/** Money moves with the press. */
export const PAID = word(
  'pay|buy|purchase|refund|donate|kaufen|kauf abschließen|bezahlen|zahlen|zahlungspflichtig|kostenpflichtig|überweisen|spenden',
  `(?:complete|confirm|submit|finish|finali[sz]e) ${OF}(?:purchase|payment|checkout|transfer|transaction)`,
);
/** These cost something where an amount stands on the page. */
export const COSTS = word('order|book|reserve|bid|subscribe|transfer|withdraw|booking|reservation|bestellen|bestellung|buchen|reservieren|bieten|gebot|abonnieren|(?:vertrag|abo) abschließen');
/** Charges described in words, often in a notice away from the button. */
export const CHARGE = word(
  'costs?|charged?|charges|billed|fees?|paid|prices?|credits?|coins?|points?|tokens?|renews?|renewal|subscription',
  'kosten|kostet|preis|gebühr(?:en)?|guthaben|punkte?|münzen?|abgebucht|belastet|berechnet|verlängert|verlängerung|abo',
);
/** A second action, as in "Close and pay" or "Stornieren, neu kaufen". */
export const ALSO = /\s+(?:and|und|then|dann)\s+|[&,;+/]/iu;
export const BACKS_OUT = /^(?:cancel|close|end|stop|abort|abbrechen|storno|stornieren|kündigen)(?!\p{L})/iu;

/** A piece of an address that does something when it is opened. */
export const DOING = /(?:^|[/?&=_.-])(?:delete|remove|destroy|erase|log-?_?out|sign-?_?out|unsubscribe|cancel|confirm|approve|accept|reject|revoke|pay|buy|purchase|send|submit|publish|vote|like|follow|join|leave|loeschen|löschen|entfernen|abmelden|kuendigen|bestaetigen|kaufen|bezahlen)(?=$|[/?&=_.#-])/i;

/** An amount of money as it stands in a text. */
export const AMOUNT = /(?:(?:[€$£]|\b(?:EUR|USD|GBP|CHF)) ?)?\d[\d.,']*[.,]\d\d(?!\d)(?: ?(?:[€$£]|(?:EUR|USD|GBP|CHF|euros?)\b))?|(?:[€$£]|\b(?:EUR|USD|GBP|CHF)) ?\d+|\d+ ?(?:[€$£]|(?:EUR|USD|GBP|CHF|euros?)\b)/gi;
/** The word before the amount that counts. */
export const SUM = /(?<!\p{L})(?:(?:grand |order )?total|sum|amount(?: due)?|to pay|gesamt\p{L}*|summe|betrag|endbetrag|zu zahlen)(?!\p{L})/iu;

/** A line that says something went wrong, anywhere on a page. */
export const TROUBLE = word(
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
export const SAID = word(
  'try (?:it )?again|unable to|expired|declined|rejected|already (?:exists|taken|in use)|out of stock|unavailable|not available|too (?:long|short|many|large|small|high|low)',
  'existiert bereits|bereits vergeben|abgelehnt|abgelaufen|erneut versuchen|nicht verfügbar|zu (?:lang|kurz|groß|klein|hoch|niedrig)',
);
/** In a row of a table these are content too. */
export const IN_ROWS = /(?<![\p{L}])(?:missing|required|mandatory|fehlt|fehlen|erforderlich|insufficient|not enough)(?!\p{L})/giu;
/** A line that leaves open whether it worked. */
export const UNSURE = word(
  '(?:network|connection|server|gateway|unexpected) error|bad gateway|service unavailable|something went wrong|you(?: are|.re) offline',
  'connection (?:(?:was|is|has been) )?(?:lost|interrupted|closed|reset|failed)|(?:no|lost) (?:internet |network )?connection|tak(?:es|ing) (?:longer|too long)',
  'netzwerkfehler|serverfehler|verbindungsfehler|verbindung (?:(?:wurde|ist) )?(?:unterbrochen|abgebrochen|verloren|getrennt|fehlgeschlagen)|keine (?:internet|netzwerk)?verbindung|etwas (?:ist )?schiefgelaufen',
  'did(?: not|n.t) (?:answer|respond)|no (?:response|answer)|time(?:d ?| |-)?out|in time|took too long|(?:try|check) (?:it )?(?:again )?later|pending|processing|in progress|not sure|unknown',
  'keine antwort|antwortet nicht|zeitüberschreitung|später|in bearbeitung|wird (?:bearbeitet|geprüft|verarbeitet)|dauert',
);
