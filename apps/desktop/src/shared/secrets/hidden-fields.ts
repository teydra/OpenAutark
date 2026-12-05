// Field values observed in one browsing session. Keep them through navigation, in memory only.
// Owns: the in-page collectors and the bounded literal-value redactor for browser text outputs.
// Never: stores values on disk or sends them to an agent.
import { SECRET_LABEL } from './secret-places.ts';

const LIMIT = 256;
const MAX_VALUE_LENGTH = 2_000;
const MAX_RETAINED_CHARS = 16_384;
const WITHHELD = '[hidden field value]';
export type Scrub = (text: string) => string;
export const identity: Scrub = (text) => text;

export class HiddenFields {
  private readonly values = new Set<string>();
  private pattern?: RegExp;
  private full = false;
  private characters = 0;

  learn(raw: unknown): void {
    if (this.full) return;
    if (raw === null) { this.full = true; return; } // the page's bounded collector overflowed
    if (!Array.isArray(raw)) return;
    for (const value of raw) {
      if (typeof value !== 'string' || !value || this.values.has(value)) continue;
      if (value.length > MAX_VALUE_LENGTH || this.values.size >= LIMIT || this.characters + value.length > MAX_RETAINED_CHARS) { this.full = true; return; }
      this.values.add(value);
      this.characters += value.length;
      this.pattern = undefined;
    }
  }

  redact: Scrub = (text) => {
    if (!text) return text;
    if (this.full) return WITHHELD;
    if (!this.values.size) return text;
    if (!this.pattern) {
      const variants = new Set<string>();
      for (const value of this.values) {
        variants.add(value);
        variants.add(JSON.stringify(value).slice(1, -1));
        try {
          const escaped = encodeURIComponent(value);
          variants.add(escaped);
          const form = escaped.replace(/%20/g, '+');
          variants.add(form);
          // Form encoding also escapes these five characters; keep shared code independent of browser and Node types.
          variants.add(form.replace(/[!'()~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()));
        } catch { /* a lone surrogate is still covered in raw and JSON form */ }
        if (/^(?=(?:\D*\d){12,19}\D*$)[\d .\u00a0\u202f-]+$/.test(value)) {
          const digits = value.replace(/\D/g, '');
          variants.add(digits);
          variants.add(digits.replace(/(\d{4})(?=\d)/g, '$1 '));
          variants.add(digits.replace(/(\d{4})(?=\d)/g, '$1-'));
        }
      }
      const pattern = [...variants].filter(Boolean).sort((a, b) => b.length - a.length)
        .map((value) => value.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&')).join('|');
      this.pattern = new RegExp(pattern, 'g');
    }
    return text.replace(this.pattern, WITHHELD);
  };
}

/** Suppress an oversized record entirely, rather than keep a clipped, potentially partial secret for later masking. */
export function boundedLogRecord(text: string): string {
  return text.length <= 16_384 ? text : '(oversized browser log entry omitted)';
}

export const PAYMENT_FRAME = /(^|\.)(stripe\.com|stripe\.network|adyen\.com|adyenpayments\.com|braintreegateway\.com|braintree-api\.com|paypal\.com|paypalobjects\.com|mollie\.com|checkout\.com)$|^checkoutshopper-/i;
const SOURCE = [
  'const controls = "input, textarea, select";',
  'const labels = new RegExp(' + JSON.stringify(SECRET_LABEL.source) + ', "iu");',
  'const all = window !== window.top && new RegExp(' + JSON.stringify(PAYMENT_FRAME.source) + ', "i").test(location.hostname);',
  'const valueOf = (field) => {',
  '  if (!field?.matches?.(controls)) return "";',
  '  const type = String(field.type || "");',
  '  if (/^(?:hidden|submit|button|checkbox|radio|file|image|reset)$/i.test(type)) return "";',
  '  const auto = field.getAttribute("autocomplete") || "";',
  '  const name = [field.name, field.id, field.getAttribute("data-elements-stable-field-name")].join(" ");',
  '  const labelledBy = (field.getAttribute("aria-labelledby") || "").split(/\\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");',
  '  const said = [field.getAttribute("aria-label"), field.getAttribute("placeholder"), labelledBy, ...Array.from(field.labels || [], (label) => label.textContent)].join(" ");',
  '  return all || type === "password" || /(^|\\s)(cc-|one-time-code|current-password|new-password)/i.test(auto) || labels.test(name + " " + said) ? String(field.value || "") : "";',
  '};',
  'const read = () => {',
  '  const values = new Set();',
  '  for (const field of Array.from(document.querySelectorAll(controls) || [])) {',
  '    const value = valueOf(field);',
  '    if (!value) continue;',
  '    if (value.length > ' + MAX_VALUE_LENGTH + ' || values.size >= ' + LIMIT + ') return null;',
  '    values.add(value);',
  '  }',
  '  return [...values];',
  '};',
].join('\n');

export const readHiddenFieldsScript = '(() => {\n' + SOURCE + '\nreturn read();\n})()';

/** Register early listeners for fields that may be gone by the next tool read. The callback goes only to the browser host. */
export function observeHiddenFieldsScript(send: string): string {
  return '(() => {\n' + SOURCE + '\nconst emit = ' + send + ';\n' +
    'const readAll = () => { const values = read(); if (!values || values.length) emit(values); };\n' +
    'for (const name of ["input", "change"]) window.addEventListener(name, (event) => {\n' +
    '  const value = valueOf(event.composedPath?.()[0] || event.target);\n' +
    '  if (value && (name === "change" || value.length >= 3)) emit(value.length > ' + MAX_VALUE_LENGTH + ' ? null : [value]);\n' +
    '}, true);\n' +
    'for (const name of ["DOMContentLoaded", "submit", "pagehide"]) window.addEventListener(name, readAll, true);\n' +
    'if (document.readyState !== "loading") readAll();\n})()';
}
