// A code spread over one-character boxes. 23.12.2026: a sign-in page took a one-time code in six fields of one digit.
// Each field was judged alone, so only the first one (its label named the code) was masked; and its single digit was then
// hidden wherever it stood on the page. A run of such boxes is one secret: it is hidden as a whole or not at all, and only
// the whole code is ever looked for in other text, never one of its digits.
// Used by the agent's own browser (runtime/browser/page-secrets.ts), the observer in every page (hidden-fields.ts), the person's
// side tabs (main/side-driver) and the vault's redactor (runtime/secrets/redact.ts).
// Owns: which fields form a code, and where a known code stands one character at a time. Never: keeps or logs a value.

/** Boxes a code has when nothing on the page names it: fewer is a stray field, more is a puzzle or a table. */
const MIN_BOXES = 4;
const MAX_BOXES = 10;
/** A named code may be split wider than an unnamed one, but a whole grid beside one named field is not a code. */
const MAX_NAMED = 12;

/**
 * In-page source (a string: it runs in pages and in a test's vm). `codeBoxes(fields, secret)` returns the runs of `fields`
 * (document order) that hold a code: neighbouring one-character boxes of which one is `secret(field)` or their group is
 * named so (`named(text)`), or 4 to 10 boxes for digits. A grid (a sudoku) or letters without a name (a crossword) is none.
 * `boxRuns` gives every such run, code or not: what a `secret://` step typed is looked for in them (spelledAt).
 * `pageFields()`: every field of the document in its order, those in open shadow roots too – a snapshot shows them, and
 * querySelectorAll does not find them (23.12.2026: a code typed into a web component's fields stood in plain text).
 */
export const CODE_BOXES = `
const pageFields = () => {
  const every = (root) => Array.from(root.querySelectorAll('*') || []);
  if (!every(document).some((item) => item.shadowRoot)) return Array.from(document.querySelectorAll('input, textarea, select') || []);
  const walk = (root) => every(root).flatMap((item) => [...(/^(?:input|textarea|select)$/i.test(item.tagName) ? [item] : []), ...(item.shadowRoot ? walk(item.shadowRoot) : [])]);
  return walk(document);
};
// The way up and "contains" go on through the shadow roots a field stands in.
const hostOf = (item) => item.getRootNode?.()?.host;
const above = (item) => item.parentElement || hostOf(item) || null;
const holds = (outer, item) => { for (let at = item; at; at = hostOf(at)) if (outer.contains?.(at)) return true; return false; };
const around = (item, selector) => { for (let at = item; at; at = hostOf(at)) { const found = at.closest?.(selector); if (found) return found; } return null; };
const boxRuns = (fields, secret) => {
  const said = (field, name) => String(field.getAttribute?.(name) ?? '');
  const typed = (field) => /^(?:text|tel|number|password|search|)$/i.test(String(field.type || '')) && !/^(?:select|textarea)$/i.test(String(field.tagName || ''));
  const box = (field) => said(field, 'maxlength') === '1' || field.maxLength === 1;
  const thin = (field) => String(field.value || '').length <= 1 && !(field.offsetWidth > 120);
  const digit = (field) => /^(?:tel|number)$/i.test(String(field.type || '')) || /numeric|decimal/i.test(said(field, 'inputmode')) || /\\\\d|0-9/.test(said(field, 'pattern')) || /^\\d$/.test(String(field.value || ''));
  const alike = (a, b) => thin(a) && thin(b) && String(a.type || '') === String(b.type || '') && said(a, 'class') === said(b, 'class');
  const linked = (a, b) => (box(a) || box(b)) && (box(a) || secret(a)) && (box(b) || secret(b)) || alike(a, b);
  const runs = [];
  let run = [];
  for (const field of fields) {
    if (/^(?:hidden|submit|button|checkbox|radio|file|image|reset)$/i.test(String(field.type || ''))) continue;
    const fits = typed(field) && (box(field) || thin(field));
    if (run.length && !(fits && linked(run[run.length - 1], field))) { runs.push(run); run = []; }
    if (fits) run.push(field);
  }
  runs.push(run);
  return { runs: runs.filter((list) => list.length >= 3), box, digit };
};
const codeBoxes = (fields, secret, named) => {
  const { runs, box, digit } = boxRuns(fields, secret);
  // One walk up from each field, never every field against every other: a page may hold thousands of narrow fields (a sheet, a
  // puzzle), and a reader that is not done within its time hides nothing at all (23.12.2026).
  const rowsOf = (list) => {
    const held = new Map(); // how many fields of the run an element holds
    for (const field of list) for (let at = above(field); at; at = above(at)) held.set(at, (held.get(at) || 0) + 1);
    const rows = new Map();
    for (const field of list) {
      let row = above(field);
      while (row?.contains && held.get(row) < 2) row = above(row);
      if (rows.has(row)) rows.get(row).push(field); else rows.set(row, [field]);
    }
    return [...rows.values()];
  };
  const labelled = (list) => [...new Set(list.map((field) => around(field, 'fieldset, [role="group"]')))].some((group) => group
    && named([group.getAttribute('aria-label'), group.querySelector?.('legend')?.textContent].join(' ')) && list.every((other) => holds(group, other)));
  const digits = (list) => list.length >= ${MIN_BOXES} && list.length <= ${MAX_BOXES} && list.every((field) => box(field) && (digit(field) || !field.value)) && list.some(digit);
  return runs.flatMap((list) => {
    const rows = rowsOf(list);
    const split = rows.length > 1 && rows.every((row) => row.length >= ${MIN_BOXES});
    if (list.some(secret) || labelled(list)) {
      if (list.length <= ${MAX_NAMED}) return split ? rows : [list];
      return rows.filter((row) => row.length <= ${MAX_NAMED} && row.length >= 3 && (row.some(secret) || labelled(row) || (rows.length <= 3 && digits(row))));
    }
    if (rows.length > 2 && rows.every((row) => row.length > 2)) return [];
    return (split ? rows : [list]).filter(digits);
  });
};
// One real field under drawn boxes: the elements near it that show its value one character each.
// seen: what each element searched shows, kept for one look at the page, so thousands of fields in one table search it once.
const shownBoxes = (field, seen) => {
  const value = String(field.value || '');
  if (!value || value.length > ${MAX_BOXES}) return [];
  let near = field.parentElement || field.getRootNode?.(); // a field may stand directly in its shadow root
  for (let up = 0; near?.querySelectorAll && up < 3; up++, near = near.parentElement || (near.host ? null : near.getRootNode?.())) {
    if (!seen.has(near)) {
      const boxes = Array.from(near.querySelectorAll('*')).slice(0, 200).filter((item) => !item.children.length && !/^(?:input|textarea|select|option|script|style)$/i.test(item.tagName) && String(item.textContent || '').trim().length === 1);
      seen.set(near, { boxes, text: boxes.map((item) => item.textContent.trim()).join('') });
    }
    if (seen.get(near).text === value) return seen.get(near).boxes;
  }
  return [];
};`;

/**
 * The places in `values` (what neighbouring one-character fields hold, '' for an empty one) that show `code` or a part of
 * it. In a stretch no longer than a code: three characters in a row, or – `boxes`: the page says these are boxes of one
 * kind – fewer (a code half typed). In a longer stretch (a puzzle's grid) only the whole code.
 */
export function spelledAt(values: readonly string[], code: string, boxes = false): number[] {
  const out: number[] = [];
  for (let from = 0; from < values.length;) {
    if (values[from].length > 1) { from++; continue; }
    let to = from;
    while (to < values.length && values[to].length <= 1) to++;
    const least = to - from > MAX_NAMED ? code.length : boxes ? 1 : 3;
    for (let start = from; start < to;) {
      let end = start;
      let text = '';
      while (end < to && values[end] && code.includes(text + values[end])) text += values[end++];
      if (text && text.length >= least) for (let i = start; i < end; i++) out.push(i);
      start = text.length >= least ? Math.max(end, start + 1) : start + 1;
    }
    from = to;
  }
  return out;
}

/**
 * Whether a run of boxes nothing on the page names holds one of the `known` codes. `sure`: each takes one character only,
 * so any part counts; other narrow fields may be quantities, there the run has to hold nothing but a part of the code.
 */
export const holdsCode = (boxes: readonly string[], sure: boolean, known: readonly string[]): boolean => known.some((code) => spelledAt(boxes, code, sure).length > 0
  || (boxes.length >= MIN_BOXES && boxes.some(Boolean) && code.includes(boxes.join(''))));

/** Every place where `group` (one code's boxes) stands in `values`; [] when the page shows them otherwise. */
export function groupAt(values: readonly string[], group: readonly string[]): number[] {
  const out: number[] = [];
  for (let from = 0; from + group.length <= values.length; from++) {
    if (group.every((value, i) => values[from + i] === value)) group.forEach((_value, i) => out.push(from + i));
  }
  return out;
}

/** A page's plain text without the characters it draws in boxes, one per line, for a code still being typed (the whole code: HiddenFields.redact). */
export function maskDrawnText(text: string, shown: readonly string[], mark: string): string {
  return shown.filter(isDrawable).reduce((out, code) => out.replace(new RegExp(`(^|\\n)[ \\t]*${[...code].join('\\s{1,4}')}[ \\t]*(?=\\n|$)`, 'g'), (_all, start: string) => `${start}${mark}`), text);
}
const isDrawable = (code: string): boolean => /^[A-Za-z0-9]{1,10}$/.test(code);

/** A label around the field and its drawn boxes makes the digits part of the field's name: `- textbox "Code 4 8"`. */
export function maskDrawnNames(text: string, shown: readonly string[], mark: string): string {
  return shown.filter((code) => isDrawable(code) && code.length > 1).reduce((out, code) => out.replace(new RegExp(`^(\\s*(?:[-+−]\\s+)+'?(?:textbox|searchbox|spinbutton)\\s+"[^"\\n]*?)${[...code].join('\\s?')}(?![A-Za-z0-9])`, 'gm'), (_all, head: string) => `${head}${mark}`), text);
}

/** A known value that can stand one character per box: short, and in one piece. */
export const isBoxCode = (value: string): boolean => /^[\p{L}\p{N}]{4,12}$/u.test(value);

/**
 * One element of an outline that shows a single character: a browser snapshot (`- textbox "Digit 2" [ref=e5]: "8"`,
 * `- text: "8"`), the Windows tree (`- edit "Digit 2" [ref=e5] = "8" @10,20`, `- text "8" [ref=e6]`) or a phone's
 * (`- EditText "8" #digit_2 (tap)`), in a change list too. The dash and a role are asked for: a plain list of numbers,
 * a file's lines or a log are never read as boxes.
 */
const BOX_LINE = /^(\s*(?:[-+−]\s+)+'?[A-Za-z][\w.]*(?:\s+"(?:[^"\\]|\\.){2,}")?(?:\s+(?:\[[^\]\n]*\]|#\S+))*'?(?:\s*:|\s+=)?\s*)("?)([\p{L}\p{N}])\2(?=\s*$|\s+[[#(@])/u;

const FIELD_ROLE = /^\s*(?:[-+−]\s+)+'?(?:textbox|searchbox|spinbutton|edit|\w*EditText)\b/;
/** 1234, 987654 or 0000: what a pager, a calendar or a rating shows as well. */
const counts = (code: string): boolean => [1, -1, 0].some((step) => [...code].every((char, i) => !i || char.charCodeAt(0) - code.charCodeAt(i - 1) === step));

/**
 * `text` with every code of `codes` masked that an outline shows one character per line, whole and in order. Lines that show
 * no single character may stand between (a wrapper, a label). A longer run than a code has boxes is a grid and stays.
 * Outside text fields the same shape is often a pager or a calendar, so there only a code of six or more that does not
 * just count up or down is masked. A run that is nothing but text fields may also hold a code's first characters (three or
 * more: still being typed). `mark`: what stands instead, one for all or by code.
 */
export function maskSpread(text: string, codes: Iterable<string>, mark: string | ((code: string) => string)): string {
  const wanted = [...codes];
  if (!wanted.length || !text.includes('\n')) return text;
  const lines = text.split('\n');
  const boxes: Array<{ line: number; head: string; quote: string; char: string; field: boolean }> = [];
  for (const [line, shown] of lines.entries()) {
    const found = shown.length <= 600 ? BOX_LINE.exec(shown) : null;
    if (found) boxes.push({ line, head: found[1], quote: found[2], char: found[3], field: FIELD_ROLE.test(found[1]) });
  }
  let hit = false;
  for (let from = 0; from < boxes.length;) {
    let to = from + 1;
    while (to < boxes.length && boxes[to].line - boxes[to - 1].line <= 4) to++;
    const run = boxes.slice(from, to);
    from = to;
    if (run.length < 3 || run.length > 2 * MAX_NAMED) continue;
    const spelled = run.map((box) => box.char).join('');
    const hide = (shown: typeof run, code: string): void => {
      const instead = typeof mark === 'string' ? mark : mark(code);
      for (const box of shown) {
        if (lines[box.line].startsWith(`${box.head}${box.quote}${box.char}`)) lines[box.line] = `${box.head}${box.quote}${instead}${box.quote}${lines[box.line].slice(box.head.length + 2 * box.quote.length + box.char.length)}`;
      }
      hit = true;
    };
    for (const code of wanted) {
      if (run.length < code.length && code.startsWith(spelled) && run.every((box) => box.field)) hide(run, code);
      for (let at = spelled.indexOf(code); at >= 0; at = spelled.indexOf(code, at + code.length)) {
        const shown = run.slice(at, at + code.length);
        if (shown.every((box) => box.field) || (code.length >= 6 && !counts(code))) hide(shown, code);
      }
    }
  }
  return hit ? lines.join('\n') : text;
}
