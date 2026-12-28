// What a page in an agent's own browser holds that no snapshot, text or screenshot may show: password, card and code fields
// in all its frames, and codes split over one-character fields (shared/secrets/code-boxes.ts).
// Owns: finding them in the page, marking them for the screenshot, masking them in a snapshot. Never: keeps or logs a value
// (HiddenFields remembers them for the session, shared/secrets/hidden-fields.ts).

import { groupAt, holdsCode, maskDrawnNames, maskSpread, spelledAt } from '../../shared/secrets/code-boxes.ts';
import { PAYMENT_FRAME, SECRET_FIELD } from '../../shared/secrets/hidden-fields.ts';
import { isSecretLabel } from '../../shared/secrets/secret-places.ts';
import { hostOf, orLate, type PageLike } from './page.ts';

/** Fields read per frame: more than a long page of accounts or settings has, so only a runaway page is cut. */
const MOST_FIELDS = 2_000;
/** Evaluated in the page (a string: the runtime has no DOM types): the values of its password fields. */
const PASSWORD_VALUES = `Array.from(document.querySelectorAll('input[type=password]'), (input) => input.value).filter(Boolean).slice(0, ${MOST_FIELDS})`;
export const PASSWORD_MASK = '•••• (password field)';

/** The page's password field values (main frame, read within 1.5 s; [] when the page cannot say). Never logged. */
export async function passwordValues(page: PageLike): Promise<string[]> {
  if (!page.evaluate) return [];
  try {
    const values = await orLate<unknown>(page.evaluate(PASSWORD_VALUES), []);
    return Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string' && value.length > 0 && value.length <= 500) : [];
  } catch {
    return [];
  }
}

/** A field's line; Playwright single-quotes the whole key when the name holds ": " (`- 'textbox "Card: CVC" [ref=e3]': "123"`). */
const FIELD_LINE = /^\s*[-+−]\s+'?(textbox|combobox|spinbutton|searchbox)\b/;
const TEXT_LINE = /^(\s*[-+−]\s+text:\s*)(.+)$/;
/** A field's property between its line and its value (`- /placeholder: MM / JJ`, then `- text: …`). */
const PROP_LINE = /^\s*[-+−]\s+\/[\w-]+:/;
/** A field's value after its name and marks: `textbox "CVC" [ref=e3] [active]: 123`. */
const FIELD_VALUE = /^(.*\]'?:\s*)(\S.*)$/;
/** Hidden values this long are masked on every line (22.11.: a Stripe frame showed the number as a `text:` line under a button). */
const ANYWHERE_CHARS = 8;

/**
 * `text` with the page's hidden values masked (a snapshot or its diff shows a text box's value on the field line or on
 * a `text:` line below it): long ones on every line, short ones (a CVC, an expiry) on field lines and the line below.
 * 22.11.2026: a text box named like a card, code or password field (shared/secrets/secret-places.ts) shows no value
 * even when the page could not say which values are hidden (a frame that did not answer in time).
 * 01.12.2026 (feedback BFBC9813, expiry and CVC in clear text): a field with a placeholder writes `/placeholder:`
 * between its line and its value – the value below still belongs to the field; a quoted key is a field line too.
 */
export function maskPasswords(text: string, values: readonly string[]): string {
  const sorted = [...values].sort((a, b) => b.length - a.length);
  const mask = (line: string, all: boolean) => sorted.reduce((out, value) => (all || value.length >= ANYWHERE_CHARS ? out.split(value).join(PASSWORD_MASK) : out), line);
  const indent = (line: string) => /^\s*/.exec(line)![0].length;
  let after: { secret: boolean; indent: number } | undefined;
  return text.split('\n').map((line) => {
    const field = FIELD_LINE.exec(line);
    const below = after;
    after = undefined;
    if (field) {
      const name = /"((?:[^"\\]|\\.)*)"/.exec(line)?.[1];
      const secret = field[1] !== 'combobox' && isSecretLabel(name);
      after = { secret, indent: indent(line) };
      const out = mask(line, true);
      return secret ? out.replace(FIELD_VALUE, (_all, head: string, value: string) => `${head}${value === PASSWORD_MASK ? value : PASSWORD_MASK}`) : out;
    }
    if (below && PROP_LINE.test(line)) {
      after = below;
      return mask(line, false);
    }
    const shown = TEXT_LINE.exec(line);
    // the field's own value line: deeper in the snapshot, or in a diff (no indent kept) a value without letters
    const own = !!below && !!shown && (indent(line) > below.indent || (/^\s*[+−]/.test(line) && !/\p{L}/u.test(shown[2])));
    if (below?.secret && own) return line.replace(TEXT_LINE, (_all, head: string) => `${head}${PASSWORD_MASK}`);
    return mask(line, own);
  }).join('\n');
}

/**
 * 17.11.2026 (BEFUND-RUNTIME-JAN §6): the snapshot is an ARIA snapshot over all frames, so a card number typed into a
 * Stripe iframe showed in clear text (2 journal entries with a valid card number, 16./17.11.) – only password fields of
 * the main document were masked. Hidden now, in every frame: password fields, fields whose autocomplete names a card,
 * a one-time code or a password, fields named like a card number, CVC or expiry, and every field of a payment
 * provider's frame (Stripe, Adyen, Braintree, PayPal, Mollie, Checkout.com).
 * 22.11.2026: also a field whose label, aria-label or placeholder names a card, code or password (SECRET_LABEL – the
 * billing form of 21.11. named its field only by its label), and every hidden field is marked HIDDEN_MARK so a
 * screenshot paints over it (hiddenBoxes).
 */
export const HIDDEN_MARK = 'data-autark-hidden';
/** 23.12.2026: a code split over one-character fields is hidden as one, found by the rule the observer uses too (hidden-fields.ts, code-boxes.ts). */
const hiddenExpression = (all: boolean, marked: readonly number[] = []) => `(() => {
${SECRET_FIELD}
  const all = ${all ? 'true' : 'false'};
  const { groups, single, loose, drawn, sure } = pageCodes(pageFields(), all);
  for (const item of [...single, ...groups.flat(), ...drawn.flatMap(([, boxes]) => boxes), ...${JSON.stringify(marked)}.flatMap((at) => loose[at] || [])]) {
    if (typeof item.setAttribute === 'function') item.setAttribute('${HIDDEN_MARK}', '');
  }
  return [
    ...single.map((field) => String(field.value || '')).filter(Boolean).slice(0, ${MOST_FIELDS}),
    ...[
      ...groups.map((group) => ({ group: boxValues(group) })),
      ...drawn.map(([field]) => ({ shown: String(field.value) })),
      ...loose.map((run) => ({ loose: boxValues(run), sure: sure(run) })),
    ].slice(0, 80),
  ];
})()`;

/** What a page hides, read from all its frames just now. In memory only, never logged. */
export interface PageSecrets {
  /** Values of single fields, three characters or longer. */
  values: string[];
  /** Codes split over one-character fields, box by box ('' for an empty one). */
  groups: string[][];
  /** Codes of one field that the page draws in boxes beside it. */
  shown: string[];
}

/**
 * The page's hidden fields in all its frames (see above; a frame that does not answer within 1.5 s gives
 * none, the others still count). `known`: codes a `secret://` step typed in this session (HiddenFields.known) – boxes that
 * hold one, or a part of one, are hidden although nothing on the page names them.
 */
export async function pageSecrets(page: PageLike, known: readonly string[] = []): Promise<PageSecrets> {
  const frames: Array<{ all: boolean; run(code: string): Promise<unknown> }> = page.frames?.().map((frame) => ({ all: PAYMENT_FRAME.test(hostOf(frame.url())), run: (code: string) => frame.evaluate(code) })) ?? [];
  if (!frames.length && page.evaluate) frames.push({ all: false, run: (code) => page.evaluate!(code) });
  const out: PageSecrets = { values: [], groups: [], shown: [] };
  const isBoxes = (value: unknown): value is string[] => Array.isArray(value) && value.every((char) => typeof char === 'string');
  const found = await Promise.all(frames.map(async ({ all, run }) => { // each frame for itself: one slow frame must not unmask the rest
    const read = await orLate<unknown>(run(hiddenExpression(all)).catch(() => []), []);
    const marked: number[] = [];
    let loose = 0;
    const list = (Array.isArray(read) ? read : []).map((entry: unknown) => {
      const { loose: boxes, sure } = (entry && typeof entry === 'object' ? entry : {}) as { loose?: unknown; sure?: unknown };
      if (!isBoxes(boxes)) return entry;
      const at = loose++;
      if (!holdsCode(boxes, sure === true, known)) return undefined;
      marked.push(at);
      return { group: boxes };
    });
    if (marked.length) await orLate<unknown>(run(hiddenExpression(all, marked)).catch(() => []), []); // for the screenshot
    return list;
  }));
  for (const entry of found.flat()) {
    if (typeof entry === 'string') { if (entry.trim().length >= 3 && entry.length <= 500) out.values.push(entry); continue; } // a 1–2 character value would mask every field line it is in
    const { group, shown } = (entry ?? {}) as { group?: unknown; shown?: unknown };
    if (isBoxes(group) && group.some(Boolean)) out.groups.push(group);
    if (typeof shown === 'string' && shown) out.shown.push(shown);
  }
  // a grouped card number shows grouped or not, depending on the field
  out.values = [...new Set(out.values.flatMap((value) => (/^[\d  -]{12,23}$/.test(value) && /\D/.test(value) ? [value, value.replace(/\D/g, '')] : [value])))];
  return out;
}

/** The values of the page's single hidden fields. Never logged. */
export const hiddenValues = async (page: PageLike): Promise<string[]> => (await pageSecrets(page)).values;

/** 22.11.2026: what a screenshot paints over – the hidden fields of every frame and the boxes that draw their code, marked by pageSecrets just now. */
export async function hiddenBoxes(page: PageLike, known: readonly string[] = []): Promise<unknown[]> {
  await pageSecrets(page, known);
  return (page.frames?.() ?? []).flatMap((frame) => (frame.locator ? [frame.locator(`[${HIDDEN_MARK}]`)] : []));
}

/** Field roles whose value a person types (a combobox shows a choice). */
const TYPED_LINE = /^\s*[-+−]\s+'?(?:textbox|searchbox|spinbutton)\b/;
/** An element without a name that holds only text: `- generic [ref=e12]: "4"`, `- text: 4 8 1`. */
const DRAWN_LINE = /^(\s*[-+−]\s+(?!(?:textbox|searchbox|spinbutton|combobox)\b)\w+(?:\s+\[[^\]]*\])*:\s*)(\S.*)$/;
const unquoted = (value: string): string => value.trim().replace(/^(["'])(.*)\1$/, '$2');

/**
 * `text` (a snapshot) with split codes masked as the value of their own lines only: one digit is never looked for in running
 * text. A code's boxes are found by what they hold in order; when the page changed in between, by any of their characters.
 */
export function maskCodes(text: string, secrets: Pick<PageSecrets, 'groups' | 'shown'>, known: readonly string[] = []): string {
  if (!secrets.groups.length && !secrets.shown.length && !known.length) return text;
  const lines = text.split('\n');
  const fields: Array<{ line: number; at: number; value: string }> = []; // its line, the line its value is on
  lines.forEach((line, index) => {
    if (!TYPED_LINE.test(line)) return;
    const inline = FIELD_VALUE.exec(line);
    let at = index;
    let value = inline ? unquoted(inline[2]) : '';
    if (!inline && /:\s*$/.test(line)) {
      let below = index + 1;
      while (below < lines.length && PROP_LINE.test(lines[below])) below++;
      const shown = TEXT_LINE.exec(lines[below] ?? '');
      if (shown) { at = below; value = unquoted(shown[2]); }
    }
    fields.push({ line: index, at, value });
  });
  const hide = new Set<number>();
  const values = fields.map((field) => field.value);
  for (const group of secrets.groups) {
    const places = groupAt(values, group);
    if (places.length) for (const at of places) hide.add(fields[at].at);
    else for (const field of fields) if (field.value.length === 1 && group.includes(field.value)) hide.add(field.at);
  }
  for (const code of known) for (const at of spelledAt(values, code)) hide.add(fields[at].at);
  const drawn = lines.flatMap((line, index) => {
    const found = DRAWN_LINE.exec(line);
    const value = found ? unquoted(found[2]).replace(/\s/g, '') : '';
    return value && value.length <= 10 && !fields.some((field) => field.at === index) ? [{ index, value }] : [];
  });
  for (const code of secrets.shown) {
    const own = fields.filter((field) => field.value === code);
    for (const field of own) hide.add(field.at);
    const runs: number[][] = [];
    for (let from = 0; from < drawn.length; from++) {
      let said = '';
      for (let to = from; to < drawn.length && code.startsWith(said + drawn[to].value); to++) {
        said += drawn[to].value;
        if (said === code) { runs.push(drawn.slice(from, to + 1).map((item) => item.index)); break; }
      }
    }
    const far = (run: number[]) => Math.min(...own.map((field) => Math.abs(field.line - run[0])), lines.length);
    // one or two characters stand elsewhere too ("4"): only the boxes nearest to the field are its own
    for (const run of code.length >= 3 ? runs : runs.sort((a, b) => far(a) - far(b)).slice(0, 1)) for (const index of run) hide.add(index);
  }
  for (const index of hide) {
    const found = FIELD_VALUE.exec(lines[index]) ?? TEXT_LINE.exec(lines[index]) ?? DRAWN_LINE.exec(lines[index]);
    if (found) lines[index] = `${found[1]}${PASSWORD_MASK}`;
  }
  return maskSpread(maskDrawnNames(lines.join('\n'), secrets.shown, PASSWORD_MASK), known, PASSWORD_MASK);
}
