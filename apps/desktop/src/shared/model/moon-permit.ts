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
export const SENDS = /^(?:send(?: (?:it|now|message|e-?mail|mail|reply|text|sms|request|inquiry|enquiry|feedback|form))?|submit(?: (?:form|message|request|feedback))?|(?:(?:nachricht|e-?mail|mail|antwort|anfrage|feedback|formular|sms|jetzt) )?(?:ab)?(?:senden|schicken))$/i;

export const bareName = (name: string) => name.replace(MARKS, '').replace(/\s+/g, ' ').trim();
/** Does a button with this name do nothing but send? "Send money", "Send to all" and "Delete" are none. */
export const isSendName = (name: string) => SENDS.test(bareName(name).replace(KEYS, ''));
