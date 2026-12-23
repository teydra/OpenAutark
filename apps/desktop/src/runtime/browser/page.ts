// Page-level browser work for agents' own browsers: the structural Playwright surface we use (incl. the CDP session
// the live view screencasts through, view.ts), locating a target (ARIA ref from the last snapshot, role+name, label,
// placeholder, text or CSS), one action with Playwright's actionability checks (a pointer action first moves the
// page's mouse there, motion.ts), the AI-mode ARIA snapshot, reading one field for the vault and the page's password
// field values (masked in every snapshot).
// Owns: target → locator rules, action dispatch, error translation into short sentences, snapshot truncation, titles.
// Never: launches browsers or keeps state (service.ts does), or uses JS clicks instead of real pointer events.

import { WorkforceError } from '../../shared/errors.ts';
import type { MotionStyle } from '../../shared/model/pointer-motion.ts';
import { moveTo, POINTER_ACTIONS, type PointerMove } from './motion.ts';
import { pageSelectScript, SELECT_WAIT_MS } from '../../shared/model/page-select.ts';
import { groupAt, holdsCode, maskSpread, spelledAt } from '../../shared/secrets/code-boxes.ts';
import { PAYMENT_FRAME, SECRET_FIELD } from '../../shared/secrets/hidden-fields.ts';
import { isSecretLabel } from '../../shared/secrets/secret-places.ts';

export interface LocatorLike {
  click(options?: { timeout?: number; button?: 'left' | 'right' | 'middle'; delay?: number }): Promise<void>;
  dblclick(options?: { timeout?: number }): Promise<void>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  pressSequentially(text: string, options?: { delay?: number; timeout?: number }): Promise<void>;
  press(key: string, options?: { timeout?: number }): Promise<void>;
  selectOption(values: string[], options?: { timeout?: number }): Promise<unknown>;
  check(options?: { timeout?: number }): Promise<void>;
  uncheck(options?: { timeout?: number }): Promise<void>;
  hover(options?: { timeout?: number }): Promise<void>;
  scrollIntoViewIfNeeded(options?: { timeout?: number }): Promise<void>;
  setInputFiles(files: string[], options?: { timeout?: number }): Promise<void>;
  innerText(options?: { timeout?: number }): Promise<string>;
  /** Browser-Ask (target.ts): a function expression run in the page with the element (Playwright's own); absent in fakes. */
  evaluate?(pageFunction: string, arg?: unknown, options?: { timeout?: number }): Promise<unknown>;
  first(): LocatorLike;
  nth(index: number): LocatorLike;
  boundingBox?(options?: { timeout?: number }): Promise<{ x: number; y: number; width: number; height: number } | null>;
}

export interface DownloadLike {
  suggestedFilename(): string;
  saveAs(path: string): Promise<void>;
}

export interface PageLike {
  url(): string;
  title(): Promise<string>;
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'commit'; timeout?: number }): Promise<unknown>;
  goBack(options?: { waitUntil?: 'domcontentloaded'; timeout?: number }): Promise<unknown>;
  goForward(options?: { waitUntil?: 'domcontentloaded'; timeout?: number }): Promise<unknown>;
  reload(options?: { waitUntil?: 'domcontentloaded'; timeout?: number }): Promise<unknown>;
  ariaSnapshot(options?: { mode?: 'ai' | 'default'; timeout?: number }): Promise<string>;
  locator(selector: string): LocatorLike;
  getByRole(role: string, options?: { name?: string; exact?: boolean }): LocatorLike;
  getByText(text: string, options?: { exact?: boolean }): LocatorLike;
  getByLabel(text: string, options?: { exact?: boolean }): LocatorLike;
  getByPlaceholder(text: string, options?: { exact?: boolean }): LocatorLike;
  screenshot(options?: { type?: 'jpeg' | 'png'; quality?: number; fullPage?: boolean; scale?: 'css' | 'device'; timeout?: number; mask?: unknown[]; maskColor?: string }): Promise<Uint8Array>;
  waitForLoadState(state?: 'load' | 'domcontentloaded' | 'networkidle', options?: { timeout?: number }): Promise<void>;
  bringToFront(): Promise<void>;
  close(): Promise<void>;
  isClosed(): boolean;
  keyboard: { press(key: string): Promise<void> };
  mouse: { wheel(deltaX: number, deltaY: number): Promise<void>; move?(x: number, y: number): Promise<void> };
  on(event: 'download', listener: (download: DownloadLike) => void): unknown;
  /** browser.eval, waits for the page, password fields: an expression evaluated in the page, awaited when it is a promise. */
  evaluate?(expression: string): Promise<unknown>;
  /** BEFUND §6: the page's frames (the main one first), for the hidden fields of a payment iframe. */
  frames?(): Array<{ url(): string; evaluate(expression: string): Promise<unknown>; locator?(selector: string): unknown }>;
  waitForURL?(url: (url: URL) => boolean, options?: { timeout?: number; waitUntil?: 'commit' }): Promise<void>;
  viewportSize?(): { width: number; height: number } | null;
}

/** A Chrome DevTools Protocol session on one page (Playwright's CDPSession). Events carry plain JSON. */
export interface CdpSessionLike {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, listener: (payload: never) => void): unknown;
  off(event: string, listener: (payload: never) => void): unknown;
  detach(): Promise<void>;
}

/** A profile's cookies and per-site storage as the browser itself hands them out (Playwright's storage state). */
export interface StorageStateLike { cookies: Array<Record<string, unknown>>; origins: Array<Record<string, unknown>> }

export interface ContextLike {
  exposeBinding?(name: string, callback: (source: unknown, values: unknown) => void): Promise<void>;
  addInitScript?(script: string): Promise<void>;
  pages(): PageLike[];
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
  on(event: 'close', listener: () => void): unknown;
  on(event: 'page', listener: (page: PageLike) => void): unknown;
  setDefaultTimeout(ms: number): void;
  /** Chromium only (every agent browser is Chrome or Edge); absent in fakes without a live view. */
  newCDPSession?(page: PageLike): Promise<CdpSessionLike>;
  /** Umzug 21.11.2026: the profile's sign-ins read and set through the browser (devices/sync/kinds/browser.ts); absent in fakes. */
  storageState?(options?: { indexedDB?: boolean }): Promise<StorageStateLike>;
  setStorageState?(state: StorageStateLike): Promise<void>;
}

export interface BrowserTarget {
  ref?: string; // from browser.snapshot ("e12")
  role?: string; // ARIA role ("button", "link", "textbox" …) with optional name
  name?: string;
  label?: string;
  placeholder?: string;
  text?: string;
  css?: string;
  exact?: boolean;
  nth?: number; // pick one of several matches (0-based)
}

export type BrowserAction =
  | 'click' | 'double_click' | 'right_click' | 'fill' | 'type' | 'press' | 'select' | 'check' | 'uncheck' | 'hover'
  | 'scroll_into_view' | 'upload' | 'scroll' | 'back' | 'forward' | 'reload' | 'drag';

/** Actions that need an element target (the rest work on the page). */
export const ELEMENT_ACTIONS: ReadonlySet<BrowserAction> = new Set<BrowserAction>([
  'click', 'double_click', 'right_click', 'fill', 'type', 'select', 'check', 'uncheck', 'hover', 'scroll_into_view', 'upload',
]);

const ROLES = new Set([
  'alert', 'alertdialog', 'application', 'article', 'banner', 'blockquote', 'button', 'caption', 'cell', 'checkbox', 'code',
  'columnheader', 'combobox', 'complementary', 'contentinfo', 'definition', 'deletion', 'dialog', 'directory', 'document',
  'emphasis', 'feed', 'figure', 'form', 'generic', 'grid', 'gridcell', 'group', 'heading', 'img', 'insertion', 'link', 'list',
  'listbox', 'listitem', 'log', 'main', 'marquee', 'math', 'meter', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'navigation', 'none', 'note', 'option', 'paragraph', 'presentation', 'progressbar', 'radio', 'radiogroup',
  'region', 'row', 'rowgroup', 'rowheader', 'scrollbar', 'search', 'searchbox', 'separator', 'slider', 'spinbutton', 'status',
  'strong', 'subscript', 'superscript', 'switch', 'tab', 'table', 'tablist', 'tabpanel', 'term', 'textbox', 'time', 'timer',
  'toolbar', 'tooltip', 'tree', 'treegrid', 'treeitem',
]);

/** Locator for a target; exactly one way of addressing is used (ref wins). */
export function locate(page: PageLike, target: BrowserTarget): LocatorLike {
  let locator: LocatorLike;
  if (target.ref) {
    if (!/^[a-z0-9]{1,24}$/i.test(target.ref)) throw new WorkforceError('bad_request', `Invalid ref "${target.ref}". Use a ref like e12 from browser.snapshot.`);
    locator = page.locator(`aria-ref=${target.ref}`);
  } else if (target.role) {
    const role = target.role.toLowerCase();
    if (!ROLES.has(role)) throw new WorkforceError('bad_request', `Unknown ARIA role "${target.role}".`);
    locator = page.getByRole(role, target.name !== undefined ? { name: target.name, exact: target.exact } : undefined);
  } else if (target.label) {
    locator = page.getByLabel(target.label, { exact: target.exact });
  } else if (target.placeholder) {
    locator = page.getByPlaceholder(target.placeholder, { exact: target.exact });
  } else if (target.text) {
    locator = page.getByText(target.text, { exact: target.exact });
  } else if (target.css) {
    locator = page.locator(target.css);
  } else {
    throw new WorkforceError('bad_request', 'Say which element: ref (from browser.snapshot), role+name, label, placeholder, text or css.');
  }
  return target.nth !== undefined ? locator.nth(target.nth) : locator;
}

/** Short description of a target for summaries and errors. */
export function describeTarget(target: BrowserTarget | undefined): string {
  if (!target) return 'the page';
  if (target.ref) return `element ${target.ref}`;
  if (target.role) return `${target.role}${target.name ? ` "${target.name}"` : ''}`;
  if (target.label) return `field "${target.label}"`;
  if (target.placeholder) return `field "${target.placeholder}"`;
  if (target.text) return `"${target.text}"`;
  return target.css ? `css ${target.css}` : 'element';
}

/** Translates Playwright errors (strict mode, timeouts with actionability logs) into short sentences. */
export function translateError(error: unknown, target: BrowserTarget | undefined): WorkforceError {
  if (error instanceof WorkforceError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const what = describeTarget(target);
  const strict = /strict mode violation: .*? resolved to (\d+) elements/s.exec(message);
  if (strict) return new WorkforceError('conflict', `${strict[1]} elements match ${what}. Use a ref from browser.snapshot, add a name, or pick one with nth.`);
  if (/aria-ref=.*(not found|does not match|stale)/i.test(message) || /Unknown ref/i.test(message)) {
    return new WorkforceError('not_found', `${what} is not on the page any more. Take a new browser.snapshot.`);
  }
  if (/Timeout \d+ms exceeded|TimeoutError/i.test(message)) {
    const reasons = ['not visible', 'not enabled', 'not editable', 'not stable', 'intercepts pointer events', 'detached', 'waiting for locator', 'waiting for navigation']
      .filter((reason) => message.includes(reason));
    // Playwright names the element on top ("<div class="cookie">…</div> … intercepts pointer events") – say it, so the
    // agent knows what to dismiss or click first, instead of guessing a dialog or banner.
    const cover = /(<[a-zA-Z][^\n>]{0,200}?>)[^\n]{0,200}?intercepts pointer events/.exec(message);
    const why = reasons.includes('intercepts pointer events') ? (cover ? `${cover[1].slice(0, 160)} lies over it` : 'something else covers it')
      : reasons.includes('not visible') ? 'it is not visible'
        : reasons.includes('not enabled') ? 'it is disabled'
          : reasons.includes('not editable') ? 'it is not editable'
            : reasons.includes('waiting for locator') ? 'it was not found'
              : 'it did not become ready';
    return new WorkforceError('timeout', `Could not act on ${what}: ${why}. Take a new browser.snapshot and try another target.`);
  }
  if (/Target page, context or browser has been closed|Target closed/i.test(message)) {
    return new WorkforceError('unavailable', 'The browser tab was closed. Open the page again.');
  }
  if (/net::ERR_[A-Z_]+/.test(message)) {
    return new WorkforceError('unavailable', `The page could not be loaded (${/net::ERR_[A-Z_]+/.exec(message)![0]}).`);
  }
  return new WorkforceError('internal', `The browser action failed: ${message.split('\n')[0].slice(0, 240)}`);
}

export interface PerformInput {
  action: BrowserAction;
  target?: BrowserTarget;
  value?: string; // fill / type
  values?: string[]; // select
  key?: string; // press
  files?: string[]; // upload (absolute paths, already checked to be inside the workspace)
  amount?: number; // scroll pixels (positive = down)
  timeoutMs: number;
  /** How the mouse travels to the element of a pointer action first (motion.ts); undefined: no move of ours. */
  motion?: MotionStyle;
  /** The pace of that move (pointer-pace.ts). */
  pace?: number;
}

/** Runs one action with Playwright's waiting and actionability checks; returns the pointer's move (pointer actions with a motion). */
export async function perform(page: PageLike, input: PerformInput): Promise<PointerMove | undefined> {
  const timeout = input.timeoutMs;
  const nav = { waitUntil: 'domcontentloaded' as const, timeout: Math.max(timeout, 15_000) };
  if (ELEMENT_ACTIONS.has(input.action) && !input.target) throw new WorkforceError('bad_request', `${input.action} needs a target element.`);
  const element = () => locate(page, input.target!);
  const moved = input.motion && input.target && POINTER_ACTIONS.has(input.action) ? await moveTo(page, element(), input.motion, Math.min(timeout, 3000), input.pace) : undefined;
  await act(page, input, element, timeout, nav, moved?.pressMs ?? 0);
  return moved;
}

async function act(page: PageLike, input: PerformInput, element: () => LocatorLike, timeout: number, nav: { waitUntil: 'domcontentloaded'; timeout: number }, hold: number): Promise<void> {
  const delay = hold > 0 ? { delay: hold } : {};
  switch (input.action) {
    case 'click': return element().click({ timeout, ...delay });
    case 'double_click': return element().dblclick({ timeout });
    case 'right_click': return element().click({ timeout, button: 'right', ...delay });
    case 'fill':
      if (input.value === undefined) throw new WorkforceError('bad_request', 'fill needs a value.');
      return element().fill(input.value, { timeout });
    case 'type':
      // Real key presses (autocomplete fields, editors that ignore programmatic values).
      if (input.value === undefined) throw new WorkforceError('bad_request', 'type needs a value.');
      if (input.value.length > 2000) throw new WorkforceError('bad_request', 'Type at most 2000 characters at once (use fill for long text).');
      return element().pressSequentially(input.value, { delay: 15, timeout: Math.max(timeout, input.value.length * 40) });
    case 'press': {
      const key = input.key?.trim();
      if (!key || !/^[A-Za-z0-9+]{1,40}$/.test(key.replace(/[-_ ]/g, ''))) throw new WorkforceError('bad_request', 'press needs a key like "Enter", "Tab", "Escape" or "Control+A".');
      if (input.target) return element().press(key, { timeout });
      return page.keyboard.press(key);
    }
    case 'select':
      if (!input.values?.length && input.value === undefined) throw new WorkforceError('bad_request', 'select needs values (option labels or values).');
      await element().selectOption(input.values?.length ? input.values : [input.value!], { timeout });
      return;
    case 'check': return element().check({ timeout });
    case 'uncheck': return element().uncheck({ timeout });
    case 'hover': return element().hover({ timeout });
    case 'scroll_into_view': return element().scrollIntoViewIfNeeded({ timeout });
    case 'upload':
      if (!input.files?.length) throw new WorkforceError('bad_request', 'upload needs files.');
      return element().setInputFiles(input.files, { timeout });
    case 'scroll': {
      const amount = input.amount ?? 600;
      if (!Number.isFinite(amount) || Math.abs(amount) > 20_000) throw new WorkforceError('bad_request', 'Scroll by at most 20000 pixels.');
      if (input.target) await element().scrollIntoViewIfNeeded({ timeout });
      return page.mouse.wheel(0, amount);
    }
    case 'drag': throw new WorkforceError('bad_request', "drag works in the person's browser (where: chat or global), not in my own.");
    case 'back': await page.goBack(nav); return;
    case 'forward': await page.goForward(nav); return;
    case 'reload': await page.reload(nav); return;
    default:
      throw new WorkforceError('bad_request', `Unknown browser action "${String(input.action)}".`);
  }
}

/** AI-mode ARIA snapshot with element refs, truncated for the model. */
export async function snapshotText(page: PageLike, maxChars = 24_000): Promise<{ text: string; truncated: boolean }> {
  const raw = await page.ariaSnapshot({ mode: 'ai', timeout: 15_000 });
  if (raw.length <= maxChars) return { text: raw, truncated: false };
  const cut = raw.lastIndexOf('\n', maxChars);
  const end = cut > 0 ? cut : maxChars;
  return { text: `${raw.slice(0, end)}\n… (snapshot truncated: ${raw.length - end} more characters – browser.snapshot with query finds one element among them, with text: true it gives what the page says)`, truncated: true };
}

/** Normalises what an agent typed into a navigable http(s) URL. */
export function normaliseUrl(input: string): string {
  const raw = input.trim();
  if (!raw) throw new WorkforceError('bad_request', 'Give a URL.');
  if (raw === 'about:blank') return raw;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try { url = new URL(withScheme); } catch { throw new WorkforceError('bad_request', `"${raw}" is not a valid URL.`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new WorkforceError('bad_request', 'Only http and https pages can be opened.');
  return url.href;
}

/** The page title (at most 300 characters; '' when the page cannot answer). Untrusted page text. */
export async function safeTitle(page: PageLike): Promise<string> {
  try { return (await page.title()).slice(0, 300); } catch { return ''; }
}

/** What `read` gives within `ms`, else `late`: a busy page must not hold a live view or a step up. */
export async function orLate<T>(read: Promise<T>, late: T, ms = 1500): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(late), ms); timer.unref?.(); });
  try { return await Promise.race([read, timeout]); } finally { clearTimeout(timer); }
}

/** safeTitle, '' when the page does not answer in time. */
export const titleWithin = (page: PageLike): Promise<string> => orLate(safeTitle(page), '');

/**
 * What an element holds – a field's value (input, textarea, select; `password` for a password field),
 * else its text – read inside the runtime only for browser.save_secret (BrowserService.fieldValue); never logged.
 */
export async function readField(target: LocatorLike, timeoutMs: number): Promise<{ value: string; password: boolean }> {
  const field = target as LocatorLike & { inputValue?(options?: { timeout?: number }): Promise<string>; getAttribute?(name: string, options?: { timeout?: number }): Promise<string | null> };
  if (typeof field.inputValue === 'function') {
    try {
      const value = await field.inputValue({ timeout: timeoutMs });
      const type = typeof field.getAttribute === 'function' ? await field.getAttribute('type', { timeout: timeoutMs }).catch(() => null) : null;
      return { value, password: type?.toLowerCase() === 'password' };
    } catch (error) {
      if (!/<input>|<textarea>|<select>/i.test(error instanceof Error ? error.message : String(error))) throw translateError(error, undefined);
    }
  }
  try { return { value: (await target.innerText({ timeout: timeoutMs })).trim(), password: false }; } catch (error) { throw translateError(error, undefined); }
}

/** Evaluated in the page (a string: the runtime has no DOM types): the values of its password fields. */
const PASSWORD_VALUES = "Array.from(document.querySelectorAll('input[type=password]'), (input) => input.value).filter(Boolean).slice(0, 20)";
export const PASSWORD_MASK = '•••• (password field)';

/** The page's password field values (main frame, at most 20, read within 1.5 s; [] when the page cannot say). Never logged. */
export async function passwordValues(page: PageLike): Promise<string[]> {
  if (!page.evaluate) return [];
  try {
    const values = await orLate<unknown>(page.evaluate(PASSWORD_VALUES), []);
    return Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string' && value.length > 0 && value.length <= 500) : [];
  } catch {
    return [];
  }
}

/**
 * The next press opens a drop-down's list in the page itself, where the live view shows it (shared/model/page-select.ts);
 * `on` false closes such a list. In every frame, side by side; a page that does not answer never holds the click up.
 */
export async function drawSelects(page: PageLike, on: boolean): Promise<void> {
  const script = pageSelectScript(on);
  try {
    const frames = page.frames?.() ?? (page.evaluate ? [{ evaluate: (code: string) => page.evaluate!(code) }] : []);
    await orLate(Promise.allSettled(frames.map(async (frame) => frame.evaluate(script))), [], SELECT_WAIT_MS);
  } catch { /* the page is gone: its list went with it */ }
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
  const fields = Array.from(document.querySelectorAll('input, textarea, select'));
  const { groups, single } = hiddenFields(fields, all);
  const known = new Set(groups.flat());
  const { runs, box } = boxRuns(fields, (field) => secretField(field, all));
  const loose = runs.filter((run) => run.length <= 12 && !run.some((field) => known.has(field)));
  const drawn = single.map((field) => [field, shownBoxes(field)]).filter(([, boxes]) => boxes.length);
  for (const item of [...single, ...known, ...drawn.flatMap(([, boxes]) => boxes), ...${JSON.stringify(marked)}.flatMap((at) => loose[at] || [])]) {
    if (typeof item.setAttribute === 'function') item.setAttribute('${HIDDEN_MARK}', '');
  }
  return [
    ...single.map((field) => String(field.value || '')).filter(Boolean).slice(0, 20),
    ...groups.map((group) => ({ group: boxValues(group) })),
    ...drawn.map(([field]) => ({ shown: String(field.value) })),
    ...loose.map((run) => ({ loose: boxValues(run), sure: run.every(box) })),
  ].slice(0, 80);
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
 * The page's hidden fields in all its frames (see above; at most 40 values; a frame that does not answer within 1.5 s gives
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
  out.values = [...new Set(out.values.flatMap((value) => (/^[\d  -]{12,23}$/.test(value) && /\D/.test(value) ? [value, value.replace(/\D/g, '')] : [value])))].slice(0, 40);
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
  return maskSpread(lines.join('\n'), known, PASSWORD_MASK);
}

/** A page's plain text without the characters it draws in boxes, one per line, for a code still being typed (the whole code: HiddenFields.redact). */
export function maskDrawnText(text: string, shown: readonly string[]): string {
  return shown.filter(isDrawable).reduce((out, code) => out.replace(new RegExp(`(^|\\n)[ \\t]*${[...code].join('\\s{1,4}')}[ \\t]*(?=\\n|$)`, 'g'), `$1${PASSWORD_MASK}`), text);
}
const isDrawable = (code: string): boolean => /^[A-Za-z0-9]{1,10}$/.test(code);

/** Host of a page URL ('' for about:blank or invalid). */
export function hostOf(url: string): string {
  try { return new URL(url).hostname; } catch { return ''; }
}
