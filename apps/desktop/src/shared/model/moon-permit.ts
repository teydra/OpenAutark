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
  /** What else the form may show or hold, each whole: a sentence that stands there, or the name of a hidden field. The agent has
   *  read it and accepts it; the words below are only a net under that, for money and for what no message does. */
  also?: string[];
}

/** Signs that only turn the reading direction; Gmail puts them into its button names. */
export const MARKS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** The keys a button names behind its own name: "Send (Ctrl+Enter)". */
export const KEYS = /[\s(]+(?:(?:ctrl|strg|cmd|command|alt|shift|umschalt|enter|eingabe|return|[⌘⌥⇧⌃↵⏎])[\s+-]*)+\)?$/i;
/** "Submit" is none of them: it closes an order or an account as well as a letter, and its name does not say which. */
export const SENDS = /^(?:send(?: (?:it|now|message|e-?mail|mail|reply|text|sms|request|inquiry|enquiry|feedback|form))?|(?:(?:nachricht|e-?mail|mail|antwort|anfrage|feedback|formular|sms|jetzt) )?(?:ab)?(?:senden|schicken))$/i;
/** Words for something else than a message. Where a form says one of them, its "Send" stays with the agent. */
export const OTHER = /(?<![a-zäöüß])(?:delet(?:e[ds]?|ing|ion)|eras(?:e[ds]?|ing|ure)|remov(?:e[ds]?|ing|al)|cancel(?:s|l?ed|l?ing|lation)?|unsubscribe[ds]?|terminat(?:e[ds]?|ion)|(?:close|deactivate)s? (?:my |your |the )?account|publish(?:e[ds]|ing)?|post publicly|public (?:reviews?|comments?|posts?)|pay|payments?|buy|purchase|checkout|(?:place|confirm) (?:my |your |the |an )?order|order now|transfer|donat(?:e|ion)|withdraw|(?:log(?:s|ged|ging)?|sign(?:s|ed|ing)?)(?:[ _-]?| you | me )(?:out|off)|(?:konto |account )?(?:ge)?lösch(?:en|t)|löschung|(?:ge)?loesch(?:en|t)|entfern(?:en|t)|(?:ge)?kündig(?:en|t|ung)|(?:ge)?kuendig(?:en|t|ung)|storn(?:o|ieren|iert|ierung)|widerruf(?:en)?|abbestell(?:en|t)|ver(?:ö|oe)ffentlich(?:en|t|ung)|(?:be)?zahl(?:en|t|st)|zahlung|(?:zahlungs|kosten)pflichtig|(?:ein)?kaufen|kauf|kasse|bestellen|überweisen|überweisung|ueberweisen|ueberweisung|spenden?|abmelden|abgemeldet|abmeldung|ausloggen|ausgeloggt|deduct(?:ed|s|ions?)?|(?<!free of |no |without )charg(?:e[ds]?|ing)|fees?|costs?|guthaben|belastet|abgebucht|abbuchung|geb(?:ü|ue)hr(?:en)?|kostet|publicly|visible to (?:everyone|everybody|anyone|all|the public)|(?:everyone|everybody|anyone) (?:can|will|may) (?:see|read)|für (?:alle|jeden) sichtbar|öffentlich(?:e[rn]? (?:kommentare?|beitr[aä]ge?|bewertung(?:en)?))?|oeffentlich)(?![a-zäöüß])/i;

/** Words for money and for the public that also stand in harmless addresses; in a sentence the agent names they count as well. */
export const NOTICE = /(?<![a-zäöüß])(?:public|paid|bill(?:s|ed|ing)?|invoiced?|credits?|balance|dollars?|euros?|cents?|prices?|subscriptions?|kosten|preise?|rechnung|berechnet|bezahlt|abo)(?![a-zäöüß])/i;
/** Words of an address that sends to more than the one who is named. A group counts only where the recipient stands in a field:
 *  an open chat may be a group itself. */
export const MANY = /(?<![a-zäöüß])(?:reply ?(?:to )?all|forward(?:s|ed|ing)?|broadcasts?|everyone|everybody|all ?(?:members|users|contacts|staff)|bulk|mass(?: ?mail(?:ing)?)?|weiterleit(?:en|ung)|(?:an )?allen|an alle|allen antworten|rund(?:mail|schreiben))(?![a-zäöüß])/i;
export const GROUPS = /(?<![a-zäöüß])(?:groups?|gruppen?)(?![a-zäöüß])/i;

/** Why the allowed press stayed out when an answer or a wait before it used up the job's time. */
export const TIME_OVER = 'the time for this job was over';

export const bareName = (name: string) => name.replace(MARKS, '').replace(/\s+/g, ' ').trim();
/** Does a button with this name do nothing but send? "Send money", "Send to all" and "Delete" are none. */
export const isSendName = (name: string) => SENDS.test(bareName(name).replace(KEYS, ''));
