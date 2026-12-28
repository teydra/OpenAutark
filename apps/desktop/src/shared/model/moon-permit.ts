// Moonwalk: the one final press an agent allows, and which buttons can be allowed at all.
// Owns: the shape of the permission and the names a sending button may have; the tool, the job and the page ask the same rule.
// Never: a button that pays, deletes, publishes or signs out. The proof on the page is moon-proof.ts.

export interface MoonPermit {
  /** The whole name of the button, as the page shows it. */
  button: string;
  /** Who gets it: what stands in `toField`, or without one the heading over the fields (a chat's name, "Contact us"). */
  to: string;
  toField?: string;
  /** Everything else that is filled in, whole; a ticked box holds "on". Without a name exactly one field may hold that text. */
  fields: { name?: string; text: string }[];
  /** What else the form may show or hold, each whole: a sentence that stands there, or the name of a hidden field. */
  also?: string[];
}

/** Signs that only turn the reading direction; Gmail puts them into its button names. */
export const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** The keys a button names behind its own name: "Send (Ctrl+Enter)". */
export const KEYS = /[\s(]+(?:(?:ctrl|strg|cmd|command|alt|shift|umschalt|enter|eingabe|return|[⌘⌥⇧⌃↵⏎])[\s+-]*)+\)?$/i;
/** "Submit" is none of them: it closes an order or an account as well as a letter, and its name does not say which. */
export const SENDS = /^(?:send(?: (?:it|now|message|e-?mail|mail|reply|text|sms|request|inquiry|enquiry|feedback|form))?|(?:(?:nachricht|e-?mail|mail|antwort|anfrage|feedback|formular|sms|jetzt) )?(?:ab)?(?:senden|schicken))$/i;
/** Words for something else than a message. Where a form says one of them, its "Send" stays with the agent. */
export const OTHER = /(?<![a-zäöüß])(?:delet(?:e|ion)|eras(?:e|ure)|remov(?:e|al)|cancel(?:lation)?|unsubscribe|terminat(?:e|ion)|(?:close|deactivate) (?:my |your |the )?account|publish|post publicly|public (?:reviews?|comments?|posts?)|pay|payments?|buy|purchase|checkout|(?:place|confirm) (?:my |your |the |an )?order|order now|transfer|donat(?:e|ion)|withdraw|(?:log|sign)[ _-]?(?:out|off)|(?:konto |account )?löschen|löschung|loeschen|entfernen|kündigen|kündigung|kuendigen|kuendigung|storn(?:o|ieren|ierung)|widerruf(?:en)?|abbestellen|veröffentlichen|veroeffentlichen|(?:be)?zahlen|zahlung|(?:zahlungs|kosten)pflichtig|(?:ein)?kaufen|kauf|kasse|bestellen|überweisen|überweisung|ueberweisen|ueberweisung|spenden?|abmelden|ausloggen|deduct(?:ed|s)?|charge[ds]|fees?|costs?|guthaben|belastet|abgebucht|abbuchung|geb(?:ü|ue)hr(?:en)?|kostet|publicly|visible to (?:everyone|everybody|anyone|all|the public)|(?:everyone|everybody|anyone) (?:can|will|may) (?:see|read)|für (?:alle|jeden) sichtbar|öffentlich(?:e[rn]? (?:kommentare?|beitr[aä]ge?|bewertung(?:en)?))?|oeffentlich)(?![a-zäöüß])/i;

/** Why the allowed press stayed out when an answer or a wait before it used up the job's time. */
export const TIME_OVER = 'the time for this job was over';

export const bareName = (name: string) => name.replace(MARKS, '').replace(/\s+/g, ' ').trim();
/** Does a button with this name do nothing but send? "Send money", "Send to all" and "Delete" are none. */
export const isSendName = (name: string) => SENDS.test(bareName(name).replace(KEYS, ''));
