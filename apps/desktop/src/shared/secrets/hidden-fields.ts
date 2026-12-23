// Field values observed in one browsing session. Keep them through navigation, in memory only.
// Owns: the in-page collectors, the one rule which fields of a page are secret, and the bounded literal-value redactor for
// browser text outputs.
// Never: stores values on disk or sends them to an agent.
import { CODE_BOXES, isBoxCode } from './code-boxes.ts';
import { SECRET_LABEL } from './secret-places.ts';

const LIMIT = 256;
const MAX_VALUE_LENGTH = 2_000;
const MAX_RETAINED_CHARS = 16_384;
const WITHHELD = '[hidden field value]';
/** A shorter value is no pattern: looked for everywhere, one digit of a code hid every such digit on the page (23.12.2026). */
const MIN_ANYWHERE = 3;
/** Codes one session keeps to find them in boxes again. */
const MAX_CODES = 20;
/**
 * What stands between the characters of a code read as text: "4 8 1" or one a line (drawn in boxes), "4","8" or "b":"8" (a
 * request that sends the boxes one by one), &b=8 (a form).
 */
const BETWEEN = '(?:\\s{1,4}|\\\\?["\']?\\s*,\\s*(?:\\\\?["\'][\\w.-]{1,40}\\\\?["\']\\s*:\\s*)?\\\\?["\']?|&[^=&\\s]{1,60}=)';
/** A code read one character at a time. */
const spread = (code: string): string => `(?<![A-Za-z0-9])${[...code].join(BETWEEN)}(?![A-Za-z0-9])`;
export type Scrub = (text: string) => string;
export const identity: Scrub = (text) => text;

export class HiddenFields {
  private readonly values = new Set<string>();
  private readonly codes = new Set<string>(); // oldest first
  private pattern?: RegExp;
  private full = false;
  private characters = 0;

  /** What a page's collector sent: a field's value each, or a list for one split code (its boxes in order, '' when empty). */
  learn(raw: unknown): void {
    if (this.full) return;
    if (raw === null) { this.full = true; return; } // the page's bounded collector overflowed
    if (!Array.isArray(raw)) return;
    for (const entry of raw) {
      const value: unknown = Array.isArray(entry) ? this.wholeCode(entry) : entry;
      if (typeof value !== 'string' || value.trim().length < MIN_ANYWHERE || this.values.has(value)) continue;
      if (value.length > MAX_VALUE_LENGTH || this.values.size >= LIMIT || this.characters + value.length > MAX_RETAINED_CHARS) { this.full = true; return; }
      this.values.add(value);
      this.characters += value.length;
      this.pattern = undefined;
    }
  }

  /** A split code typed to its end; undefined before that – a part of one ("2026") is ordinary text elsewhere. */
  private wholeCode(boxes: readonly unknown[]): string | undefined {
    if (boxes.length < 4 || !boxes.every((char) => typeof char === 'string' && char.length === 1)) return undefined;
    const code = boxes.join('');
    this.keep(code);
    return code;
  }

  private keep(code: string): void {
    if (!isBoxCode(code)) return;
    this.codes.delete(code);
    this.codes.add(code);
    if (this.codes.size > MAX_CODES) this.codes.delete(this.codes.values().next().value!);
  }

  /**
   * 23.12.2026: what a `secret://` step typed is known for certain, so it is found again in boxes nothing on the page names
   * (code-boxes.ts spelledAt). Looked for in other text only when it is plainly a one-time code: a stored name or town
   * typed into a form is ordinary text there.
   */
  typed(value: string): void {
    if (!/\d/.test(value)) return;
    this.keep(value);
    if (/^\d{6,8}$/.test(value)) this.learn([value]);
  }

  /** The codes this session knows, newest first – for finding them in boxes, never for output. */
  known(): string[] { return [...this.codes].reverse(); }

  /** An address or a title without the codes of this session. Other field values stay: the agent goes on with the address. */
  redactCodes: Scrub = (text) => [...this.codes].filter((code) => code.length >= 5).reduce((out, code) => out.split(code).join(WITHHELD).replace(new RegExp(spread(code), 'g'), WITHHELD), text);

  redact: Scrub = (text) => {
    if (!text) return text;
    if (this.full) return WITHHELD;
    if (!this.values.size) return text;
    if (!this.pattern) {
      const variants = new Set<string>();
      const apart: string[] = [];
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
        if (value.length >= 5 && isBoxCode(value)) apart.push(spread(value));
      }
      const literal = [...variants].filter(Boolean).sort((a, b) => b.length - a.length)
        .map((value) => value.replace(/[.*+?^\$\{\}()|[\]\\]/g, '\\$&'));
      this.pattern = new RegExp([...literal, ...apart].join('|'), 'g');
    }
    return text.replace(this.pattern, WITHHELD);
  };
}

/** Suppress an oversized record entirely, rather than keep a clipped, potentially partial secret for later masking. */
export function boundedLogRecord(text: string): string {
  return text.length <= 16_384 ? text : '(oversized browser log entry omitted)';
}

export const PAYMENT_FRAME = /(^|\.)(stripe\.com|stripe\.network|adyen\.com|adyenpayments\.com|braintreegateway\.com|braintree-api\.com|paypal\.com|paypalobjects\.com|mollie\.com|checkout\.com)$|^checkoutshopper-/i;
/**
 * In-page source, one rule for every reader of a page: `secretField(field, all)` – a field that holds a secret by its type,
 * autocomplete, name or label (`all`: every field, a payment provider's frame) – and `hiddenFields(fields, all)`: the split
 * codes among `fields` (code-boxes.ts) and the single secret fields beside them. `pageCodes` adds what a reader has to look
 * at once more: runs of boxes nothing names (`loose`; `sure`: each takes one character), and the boxes that draw one field's code.
 */
export const SECRET_FIELD = [
  'const labels = new RegExp(' + JSON.stringify(SECRET_LABEL.source) + ', "iu");',
  'const secretField = (field, all) => {',
  '  if (/^(?:hidden|submit|button|checkbox|radio|file|image|reset)$/i.test(String(field.type || ""))) return false;',
  '  if (all || /^password$/i.test(String(field.type || ""))) return true;',
  '  const said = (name) => String(field.getAttribute(name) || "");',
  '  if (/(^|\\s)(cc-|one-time-code|current-password|new-password)/i.test(said("autocomplete"))) return true;',
  '  const name = [field.name, field.id, said("data-elements-stable-field-name")].map((part) => String(part || "")).join(" ");',
  '  if (/(card.?number|cardnumber|cc.?num|cvc|cvv|csc|security.?code|exp.?date|expiry|expiration)/i.test(name)) return true;',
  '  const labelledBy = said("aria-labelledby").split(/\\s+/).filter(Boolean).map((id) => (field.getRootNode?.()?.host ? field.getRootNode() : document).getElementById?.(id)?.textContent || "");',
  '  return labels.test([name, said("aria-label"), said("placeholder"), ...labelledBy, ...Array.from(field.labels || [], (label) => label.textContent || "")].join(" "));',
  '};',
  CODE_BOXES,
  'const hiddenFields = (fields, all) => {',
  '  const secret = (field) => secretField(field, all);',
  '  const groups = codeBoxes(fields, secret, (text) => labels.test(text));',
  '  const boxes = new Set(groups.flat());',
  '  return { groups, single: fields.filter((field) => !boxes.has(field) && secret(field)) };',
  '};',
  'const boxValues = (group) => group.map((field) => String(field.value || ""));',
  'const pageCodes = (fields, all) => {',
  '  const { groups, single } = hiddenFields(fields, all);',
  '  const grouped = new Set(groups.flat());',
  '  const { runs, box } = boxRuns(fields, (field) => secretField(field, all));',
  '  const loose = runs.filter((run) => run.length <= 12 && !run.some((field) => grouped.has(field)));',
  '  const seen = new Map();',
  '  const drawn = single.map((field) => [field, shownBoxes(field, seen)]).filter(([, boxes]) => boxes.length);',
  '  return { groups, single, loose, drawn, sure: (run) => run.every(box) };',
  '};',
].join('\n');
const SOURCE = [
  'const controls = "input, textarea, select";',
  SECRET_FIELD,
  'const all = window !== window.top && new RegExp(' + JSON.stringify(PAYMENT_FRAME.source) + ', "i").test(location.hostname);',
  'const read = () => {',
  '  const values = new Set();',
  '  const { groups, single } = hiddenFields(pageFields(), all);',
  '  for (const field of single) {',
  '    const value = String(field.value || "");',
  '    if (!value) continue;',
  '    if (value.length > ' + MAX_VALUE_LENGTH + ' || values.size >= ' + LIMIT + ') return null;',
  '    values.add(value);',
  '  }',
  '  return [...values, ...groups.map(boxValues).filter((group) => group.some(Boolean)).slice(0, 20)];',
  '};',
].join('\n');

export const readHiddenFieldsScript = '(() => {\n' + SOURCE + '\nreturn read();\n})()';

/** Register early listeners for fields that may be gone by the next tool read. The callback goes only to the browser host. */
export function observeHiddenFieldsScript(send: string): string {
  return '(() => {\n' + SOURCE + '\nconst emit = ' + send + ';\n' +
    'const readAll = () => { const values = read(); if (!values || values.length) emit(values); };\n' +
    'for (const name of ["input", "change"]) window.addEventListener(name, (event) => {\n' +
    '  const field = event.composedPath?.()[0] || event.target;\n' +
    '  if (!field?.matches?.(controls)) return;\n' +
    '  const value = String(field.value || "");\n' +
    // a page may submit and leave on a code's last digit: the whole code is told while its boxes still stand
    '  const group = value.length <= 1 && hiddenFields(pageFields(), all).groups.find((list) => list.includes(field));\n' +
    '  if (group) { emit([boxValues(group)]); return; }\n' +
    '  if (value && secretField(field, all) && (name === "change" || value.length >= 3)) emit(value.length > ' + MAX_VALUE_LENGTH + ' ? null : [value]);\n' +
    '}, true);\n' +
    'for (const name of ["DOMContentLoaded", "submit", "pagehide"]) window.addEventListener(name, readAll, true);\n' +
    'if (document.readyState !== "loading") readAll();\n})()';
}
