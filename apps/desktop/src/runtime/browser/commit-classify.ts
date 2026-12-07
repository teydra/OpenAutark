// Browser-Ask, step 1 (Konrad 05.12.2026): the app itself sees whether a browser step sends a message, publishes or pays,
// so the person's "Ask" for message / publish / money holds in the browser too. The agent's `submit: true` counts on top
// but protects nothing by itself. A pure function over what a driver can tell about the step's target just before it runs.
// Order: money before publish before message. Around money it fails closed (unclear → money); navigation never asks.
// Known limits (each a case in test/unit/browser/commit-classify.test.ts): German and English words only; a button with
// no name in a form without text; a pay link outside a form without price or card fields; shortcuts other than Enter.
// Owns: the word lists and the decision. Never: reads a page, asks the person or calls security.gate.

import type { BrowserAction } from './page.ts';

export type CommitKind = 'message' | 'publish' | 'money' | 'none' | 'unclear';
export interface CommitClass { kind: CommitKind; reason: string }

/** What a driver tells about a step's target, read from the DOM just before the step runs. */
export interface BrowserTargetDescription {
  action: BrowserAction;
  /** press: the key as the step names it ("Enter", "Control+Enter", "Shift+Enter", "NumpadEnter"). */
  key?: string;
  /** type: whether the typed text holds a line break – keyboard typing presses Enter for it (the step's value, checked by the runtime). */
  typesNewline?: boolean;
  /** The ARIA role as in the snapshot (explicit role, else the implicit one: button, link, textbox …); for press/type the element taking the keys. */
  role?: string;
  /** The accessible name as in the snapshot: aria-label, aria-labelledby, its label, a submit input's value, else its text. */
  name?: string;
  /** The page's address (`location.href` of the element's frame). */
  url?: string;
  /** An <input>'s or <button>'s `type` attribute in lower case (submit, button, image, search …); a <button> without one is "submit". */
  inputType?: string;
  /** Whether it sits in a form: `el.form ?? el.closest('form')`, else the nearest `[role=form],[role=dialog],dialog` around it. */
  inForm?: boolean;
  /** Whether that form or dialog holds a textarea, a contenteditable or a [role=textbox] whose `value`/`innerText` is not blank. */
  formHasText?: boolean;
  /** Whether that form – or the page, outside a form – holds a card field (SECRET_FIELDS' cc-*, cardnumber, cvc of side-driver/page-script.ts) or a payment provider's iframe (PAYMENT_FRAME, shared/secrets/hidden-fields.ts). */
  formHasPayment?: boolean;
  /** press/type: whether the element taking the keys is multi-line – `isContentEditable` or a <textarea>. */
  focusEditable?: boolean;
  /** press/type in a single-line field: the name of the button Enter submits – the form's first `button:not([type]),[type=submit],[type=image]`. */
  defaultSubmitName?: string;
  /** What the region is for: the field's placeholder, the aria-label of the form/dialog/region around it and the nearest heading's text (≤ 200 characters). */
  nearbyText?: string;
}

/** Whole words in a normalized text (Unicode-aware, so "Einkaufswagen" holds no "kaufen"). */
const words = (alts: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts})(?![\\p{L}\\p{N}])`, 'u');
/** Lower case, no parenthesised hints (Gmail's "Senden (Strg+Eingabetaste)"), no bidi marks, punctuation as spaces. */
const norm = (text = '') => text.normalize('NFC').toLowerCase().replace(/[​-‏‪-‮⁦-⁩]/g, '')
  .replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const PAY = words('bezahlen|zahlen|pay|kaufen|buy|purchase|kauf abschließen|bestellen|bestellung (?:aufgeben|abschicken|abschließen|bestätigen)|(?:place|complete|submit|confirm) order|order now|spenden|donate|buchen|book now');
const CHECKOUT = words('checkout|check out|zur kasse');
const SUBSCRIBE = words('abonnieren|subscribe|upgrade|upgraden|abo abschließen');
const PRICE = /[€$£]\s?\d|\d\s?(?:[€$£]|eur\b|chf\b)|(?:pro|per|im|\/)\s?(?:monat|month|jahr|year|mo)\b/i;
const BACK = words('abbrechen|cancel|zurück|back|schließen|close|bearbeiten|edit|ändern|change|entfernen|remove');
/** A post or publish button's whole name: DE verb last ("Beitrag posten", "Alle posten"), EN verb first ("Post all"). */
const PUBLISH = /^(?:(?:jetzt|alle|\p{L}+) )?(?:posten|veröffentlichen|tweeten|twittern)$|^(?:post|publish|tweet|toot|tröt)(?: (?:all|now|it|comment|reply|update))?$|^(?:jetzt teilen|share now)$/u;
const SHARE = /^(?:teilen|share)$/u;
const COMMENT = /^(?:kommentieren|comment|kommentar (?:senden|posten|absenden|abschicken|hinzufügen)|add comment|post comment)$/u;
const REPLY = /^(?:antworten|reply|allen antworten|reply all|antwort (?:senden|posten|absenden)|send reply)$/u;
const SEND_VERB = 'senden|absenden|abschicken|verschicken|versenden';
const SEND = new RegExp(`^(?:${SEND_VERB}|send|submit)(?: |$)|(?:^| )(?:${SEND_VERB})$`, 'u');
const SEND_SELF = words('code|link|bestätigungscode|verification|passwort|password');
const HARMLESS = words('weiter|next|continue|fortfahren|abbrechen|cancel|zurück|back|schließen|close|speichern|save|entwurf|draft|suchen|suche|search|anmelden|einloggen|log in|login|sign in|registrieren|sign up|akzeptieren|accept|ablehnen|reject|zustimmen|agree|warenkorb|einkaufswagen|cart|basket');
const SEARCH = words('suche|suchen|durchsuchen|search');
const COMMENT_CTX = /(?<!\p{L})(?:kommentar|kommentier|comment|post(?:e|en|s)?(?!\p{L})|beitrag|tweet|was gibt s neues|what s happening)/u;
const CHAT_CTX = /(?<!\p{L})(?:nachricht|message|chat|schreib|antwort|reply)/u; // not "mail": a sign-in's e-mail field
/** Roles a click never submits through. */
const FIELD_ROLES = new Set(['checkbox', 'radio', 'textbox', 'searchbox', 'combobox', 'option', 'tab', 'switch', 'slider', 'menuitemcheckbox', 'menuitemradio', 'treeitem', 'heading']);
/** Sites where a reply or comment is public. */
const SOCIAL = /(?:^|\.)(?:x\.com|twitter\.com|linkedin\.com|facebook\.com|instagram\.com|threads\.net|bsky\.app|reddit\.com|youtube\.com|tiktok\.com|mastodon\.social)$/;
const LONG = 12; // a name of more words is a card's or a post's text, not a button's words

const out = (kind: CommitKind, reason: string): CommitClass => ({ kind, reason });
const hostOf = (url?: string) => { try { return url ? new URL(url).hostname.toLowerCase() : ''; } catch { return ''; } };

function click(d: BrowserTargetDescription): CommitClass {
  const role = (d.role ?? '').toLowerCase();
  if (FIELD_ROLES.has(role) && !d.inputType) return out('none', `a ${role} does not submit`);
  const name = norm(d.name);
  const n = name.split(' ').length > LONG ? '' : name;
  const priced = PRICE.test(d.name ?? '') || PRICE.test(d.nearbyText ?? '');
  const said = n ? `"${n}"` : 'a button without a name';
  if (role === 'link' && !d.inputType && !d.inForm) {
    if (PAY.test(n) && (d.formHasPayment || PRICE.test(d.name ?? ''))) return out('money', `pay link ${said} with a price or card fields`);
    return out('none', 'a link outside a form navigates');
  }
  if (PAY.test(n)) return out('money', `${said} pays or orders`);
  if (CHECKOUT.test(n)) return out('money', `${said} may complete an order (unclear, counted as money)`);
  if (SUBSCRIBE.test(n) && (priced || d.formHasPayment)) return out('money', `${said} with a price or card fields`);
  if (d.formHasPayment) {
    return BACK.test(n) ? out('none', `${said} leaves the payment form`) : out('money', `${said} submits a form with payment fields (unclear, counted as money)`);
  }
  const social = SOCIAL.test(hostOf(d.url));
  if (PUBLISH.test(n)) return out('publish', `${said} publishes`);
  if (SHARE.test(n)) return d.formHasText ? out('publish', `${said} in a form with text posts it`) : out('none', `${said} without text opens a share dialog`);
  if (COMMENT.test(n)) return d.formHasText ? out('publish', `${said} posts a comment`) : out('none', `${said} without text opens a comment field`);
  if (REPLY.test(n)) {
    if (!d.formHasText) return out('none', `${said} without text opens a reply`);
    return social ? out('publish', `${said} posts a public reply`) : out('message', `${said} sends a reply`);
  }
  if (SEND.test(n)) return SEND_SELF.test(n) ? out('none', `${said} sends a code or link to the person`) : out('message', `${said} sends`);
  if (n && HARMLESS.test(n)) return out('none', `${said} navigates, saves or signs in`);
  if (!n && d.formHasText) return out('unclear', `${said} in a form with text`);
  if (d.inputType === 'submit' && d.formHasText) return out('unclear', `submit button ${said} in a form with text`);
  return out('none', `${said}: no send, post or pay words`);
}

/** Enter (or Ctrl/Meta+Enter) in the element holding focus. */
function enter(d: BrowserTargetDescription): CommitClass {
  const context = norm(`${d.name ?? ''} ${d.nearbyText ?? ''}`);
  if ((d.role ?? '').toLowerCase() === 'searchbox' || d.inputType === 'search' || SEARCH.test(context)) return out('none', 'Enter in a search field');
  if (d.formHasPayment) return out('money', 'Enter in a form with payment fields (unclear, counted as money)');
  const field = COMMENT_CTX.test(context) ? out('publish', 'Enter in a comment or post field')
    : CHAT_CTX.test(context) ? out('message', 'Enter in a message field') : undefined;
  if (d.focusEditable) return field ?? out('unclear', 'Enter in a multi-line field of unknown purpose');
  // a single-line field: in a form Enter presses its first submit button, whose words count before the field's
  if (d.inForm && (d.defaultSubmitName || !field)) {
    const button = click({ ...d, action: 'click', role: 'button', name: d.defaultSubmitName ?? '', inputType: 'submit' });
    return { kind: button.kind, reason: `Enter submits the form: ${button.reason}` };
  }
  return field ?? out('none', 'Enter in a single-line field outside a form');
}

/** Whether a press names Enter, and with which modifier. */
function enterOf(key = ''): 'plain' | 'shift' | 'modified' | undefined {
  const parts = key.toLowerCase().split('+').map((part) => part.trim());
  if (!['enter', 'numpadenter', 'return'].includes(parts.at(-1) ?? '')) return undefined;
  return parts.includes('shift') ? 'shift' : parts.length > 1 ? 'modified' : 'plain';
}

function decide(d: BrowserTargetDescription): CommitClass {
  if (d.action === 'click' || d.action === 'double_click') return click(d);
  const key = d.action === 'press' ? enterOf(d.key) : d.action === 'type' && d.typesNewline ? 'plain' : undefined;
  if (key === 'shift') return out('none', 'Shift+Enter makes a new line');
  if (key) return enter(d);
  return out('none', `${d.action.replace(/_/g, ' ')}${d.key ? ` ${d.key}` : ''} does not submit`);
}

/**
 * The security switch a classified step belongs to (the person's Ask for message, publish or money), undefined for none:
 * money is money, publish is publish, an unclear step is a public post on the social sites above and a message elsewhere.
 */
export function commitSwitchOf(found: CommitClass, url?: string): 'message' | 'publish' | 'money' | undefined {
  if (found.kind === 'none') return undefined;
  if (found.kind === 'unclear') return SOCIAL.test(hostOf(url)) ? 'publish' : 'message';
  return found.kind;
}

/**
 * Is this browser step a commit the person may want to be asked about? money > publish > message; an unclear step near a
 * payment counts as money, and a step the agent itself marks as submit is never 'none'.
 */
export function classifyBrowserCommit(desc: BrowserTargetDescription, agentSaysSubmit = false): CommitClass {
  const found = decide(desc);
  if (found.kind === 'unclear' && (desc.formHasPayment || PRICE.test(desc.nearbyText ?? ''))) return out('money', `${found.reason}; payment nearby`);
  if (found.kind === 'none' && agentSaysSubmit) return out('unclear', `the agent marks it as submit; ${found.reason}`);
  return found;
}
