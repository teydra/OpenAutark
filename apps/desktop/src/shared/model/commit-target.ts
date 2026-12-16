// Browser-Ask, step 2 (Konrad 05.12.2026): what a step's target element is, read from the DOM just before the step runs, so
// runtime/browser/commit-classify.ts can tell whether the step sends, posts or pays. ONE source for both drivers: the person's
// browser (main/side-driver, Runtime.callFunctionOn) and an agent's own browser (runtime/browser/page.ts, Playwright's
// locator.evaluate) run the same function text in the page; the page gives back facts, never the form's text itself – only its
// SHA-256 (computed in the page) and a preview of at most 120 characters for the person's card.
// Owns: the in-page reader (DESCRIBE_TARGET), the card-field selector, the target facts and the expected-target check.
// Never: runs anything itself (a driver hands the source to its page) or decides what a step is (commit-classify.ts).

import { PAYMENT_FRAME } from '../secrets/hidden-fields.ts';

/** What the page tells about one element (runtime/browser/commit-classify.ts BrowserTargetDescription adds the step to it). */
export interface TargetRead {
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
  /** SHA-256 (hex) over the text of the form's text boxes and of the field taking the keys; '' without text. */
  textHash?: string;
  /** The first 120 characters of that text, for the person's card (the runtime masks the vault's values in it). */
  preview?: string;
}

/** The role and name a gated step was agreed for; the driver clicks only while the element still reads like this. */
export interface ExpectedTarget { role: string; name: string }

/** Card fields: autocomplete cc-*, a card number or code by name or id (the card part of side-driver/page-script.ts SECRET_FIELDS, which uses this). */
export const CARD_FIELDS = ['[autocomplete*="cc-" i]',
  ...['cardnumber', 'card_number', 'card-number', 'ccnum', 'cvc', 'cvv'].flatMap((part) => [`input[name*="${part}" i]`, `input[id*="${part}" i]`])].join(',');

/** Whether an element still reads as agreed (a missing role or name is ''). */
export const sameTarget = (expected: ExpectedTarget, read: Pick<TargetRead, 'role' | 'name'> | null | undefined): boolean =>
  (read?.role ?? '') === expected.role && (read?.name ?? '') === expected.name;

/** SHA-256 of a text, hex – plain JavaScript, so it runs in any page (crypto.subtle needs a secure context). */
const SHA256 = String.raw`
  const sha256 = (text) => {
    const bytes = new TextEncoder().encode(text), max = Math.pow(2, 32), H = [], K = [];
    for (let prime = 2, found = 0; found < 64; prime++) {
      let composite = false;
      for (let f = 2; f * f <= prime; f++) if (prime % f === 0) { composite = true; break; }
      if (composite) continue;
      if (found < 8) H[found] = (Math.pow(prime, 1 / 2) * max) | 0;
      K[found++] = (Math.pow(prime, 1 / 3) * max) | 0;
    }
    const total = ((bytes.length + 9 + 63) >> 6) << 6, buf = new Uint8Array(total), view = new DataView(buf.buffer), bits = bytes.length * 8;
    buf.set(bytes); buf[bytes.length] = 0x80;
    view.setUint32(total - 8, Math.floor(bits / max)); view.setUint32(total - 4, bits >>> 0);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let at = 0; at < total; at += 64) {
      const w = new Array(64);
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = w[i - 15], b = w[i - 2];
        w[i] = (w[i - 16] + (rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)) + w[i - 7] + (rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10))) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      [a, b, c, d, e, f, g, h].forEach((x, i) => { H[i] = (H[i] + x) | 0; });
    }
    return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
  };`;

/**
 * A function expression `(el, focus) => TargetRead | null`: `el` is the element the step acts on (for a click the control
 * itself, else the control around what was hit); with `focus` true the page's focused element instead (a key press or typing
 * without a target). role and name follow side-driver/page-script.ts roleOf/nameOf, so they read as in the snapshot.
 */
export const DESCRIBE_TARGET = String.raw`(el, focus) => {
  ${SHA256}
  if (focus) { el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement; }
  if (!el || el.nodeType !== 1) return null;
  const clip = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
  const lower = (s) => String(s || '').toLowerCase();
  const BUTTONISH = /^(submit|button|image|reset)$/;
  const INPUT_ROLE = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button', range: 'slider', search: 'searchbox', number: 'spinbutton' };
  const TAG_ROLE = { A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', IMG: 'img', SUMMARY: 'button', OPTION: 'option', H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading', H5: 'heading', H6: 'heading' };
  const roleOf = (e) => {
    const explicit = (e.getAttribute('role') || '').split(' ')[0];
    if (explicit) return explicit;
    if (e.tagName === 'INPUT') return lower(e.type) === 'hidden' ? '' : INPUT_ROLE[lower(e.type)] || 'textbox';
    if (e.tagName === 'A' && !e.hasAttribute('href')) return '';
    return TAG_ROLE[e.tagName] || (e.isContentEditable ? 'textbox' : '');
  };
  const nameOf = (e) => {
    const aria = e.getAttribute('aria-label'); if (aria && aria.trim()) return aria;
    const by = e.getAttribute('aria-labelledby');
    if (by) { const t = by.split(/\s+/).map((id) => { const n = e.ownerDocument.getElementById(id); return n ? n.textContent : ''; }).join(' '); if (t.trim()) return t; }
    const tag = e.tagName, type = lower(e.type);
    if (tag === 'INPUT' && BUTTONISH.test(type)) return type === 'image' ? e.alt || e.value || e.title || '' : e.value || e.title || '';
    if (e.labels && e.labels.length) return Array.from(e.labels, (l) => l.textContent).join(' ');
    if (tag === 'IMG') return e.alt || e.title || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.isContentEditable) return e.getAttribute('placeholder') || e.getAttribute('data-placeholder') || e.title || '';
    if ((e.textContent || '').trim()) return e.textContent;
    const inner = e.querySelector('[aria-label],img[alt],svg title');
    return inner ? inner.getAttribute('aria-label') || inner.getAttribute('alt') || inner.textContent || '' : e.title || '';
  };
  const CONTROL = 'button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=menuitem],[role=tab],[role=checkbox],[role=switch],[role=textbox],[role=searchbox],[role=combobox],[contenteditable=""],[contenteditable="true"]';
  if (!roleOf(el)) el = el.closest(CONTROL) || el;
  const EDITABLE = 'textarea,[contenteditable=""],[contenteditable="true"],[role=textbox]';
  const CARD = ${JSON.stringify(CARD_FIELDS)};
  const PAY = new RegExp(${JSON.stringify(PAYMENT_FRAME.source)}, 'i');
  const valueOf = (e) => (typeof e.value === 'string' ? e.value : e.innerText || e.textContent || '');
  const withText = (e) => !e.matches(CARD) && lower(e.type) !== 'password' && valueOf(e).trim() !== '';
  const textFields = (scope) => Array.from(scope.querySelectorAll(EDITABLE)).filter(withText);
  const form = el.form || el.closest('form') || null;
  const dialog = form ? null : el.closest('[role=form],[role=dialog],dialog');
  let scope = form || dialog, inForm = Boolean(scope), fields = scope ? textFields(scope) : [];
  if (!scope) { // a composer without a <form> (Telegram, WhatsApp Web): a text box with text up to 4 levels above the target
    let up = el;
    for (let level = 0; level <= 4 && up; level++, up = up.parentElement) {
      const found = level === 0 && el.matches(EDITABLE) && withText(el) ? [el, ...textFields(up)] : textFields(up);
      if (found.length) { scope = up; fields = found; inForm = true; break; }
    }
  }
  const values = fields.map(valueOf);
  if (el.tagName === 'INPUT' && /^(text|search|email|url|tel)$/.test(lower(el.type)) && withText(el) && !fields.includes(el)) values.push(el.value); // a single-line field takes part in the text too
  const paying = form || dialog || document;
  const formHasPayment = Boolean(paying.querySelector(CARD)) || Array.from(paying.querySelectorAll('iframe[src]')).some((f) => { try { return PAY.test(new URL(f.src, location.href).hostname); } catch { return false; } });
  let defaultSubmitName;
  if (form) { const b = form.querySelector('button:not([type]),[type=submit],[type=image]'); if (b) defaultSubmitName = clip(nameOf(b), 200); }
  let heading = '';
  for (let up = el, level = 0; up && level <= 4 && !heading; up = up.parentElement, level++) { const h = up.querySelector('h1,h2,h3,h4,[role=heading]'); if (h) heading = h.textContent; }
  const around = form || dialog || el.closest('[role=region],section[aria-label]');
  const nearby = clip([el.getAttribute('placeholder'), around && around.getAttribute('aria-label'), heading].filter(Boolean).join(' · '), 200);
  const type = lower(el.type);
  const inputType = el.tagName === 'INPUT' && (BUTTONISH.test(type) || type === 'search') ? type : el.tagName === 'BUTTON' ? type || 'submit' : undefined;
  let where = location.href;
  try { const u = new URL(location.href); where = u.origin === 'null' ? location.href : u.origin + u.pathname; } catch {}
  const joined = values.map((v) => v.slice(0, 5000)).join('\u0001');
  return {
    role: roleOf(el), name: clip(nameOf(el), 200), url: where, ...(inputType ? { inputType } : {}), inForm, formHasText: fields.length > 0, formHasPayment,
    focusEditable: el.isContentEditable === true || el.tagName === 'TEXTAREA', ...(defaultSubmitName !== undefined ? { defaultSubmitName } : {}),
    ...(nearby ? { nearbyText: nearby } : {}), textHash: values.length ? sha256(joined) : '', preview: clip(values.join(' · '), 120),
  };
}`;
