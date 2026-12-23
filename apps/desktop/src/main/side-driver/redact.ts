// What a side tab's screenshot paints over before it leaves (01.12.2026, feedback BFBC9813: the picture showed card
// number, CVC and expiry). The whole DOM (DevTools DOM.getDocument, shadow roots – closed ones too – and the frames of
// the tab's own process) names the password, card and code fields; a frame holding one, or a frame whose document the
// tab cannot read (another site's process), is covered as a whole. Fail closed: when the fields cannot be read or
// placed, or move while the picture is taken, there is no picture. 23.12.2026: a code split over one-character fields is
// covered as one: in the page itself by the rule its snapshot uses (codes.ts), in shadow roots and frames by the fields' attributes.
// Owns: which elements are covered, where they are (viewport CSS px) and the black boxes in the bitmap. Never: keeps a
// field's value, evaluates in the page's own world, or covers a value the page repeats as text.

import { isSecretLabel } from '../../shared/secrets/secret-places.ts';
import { SideError, type ImageLike } from './cdp.ts';
import { hiddenNodes } from './codes.ts';
import type { SideTab } from './tab.ts';

/** A node as DOM.getDocument gives it (the parts read here). */
export interface DomNode {
  nodeType: number;
  nodeName: string;
  localName?: string;
  nodeValue?: string;
  backendNodeId: number;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  shadowRootType?: string;
  contentDocument?: DomNode;
}

export interface Box { left: number; top: number; right: number; bottom: number }
/** A part of the visible page, CSS px. */
export interface Rect { x: number; y: number; width: number; height: number }
/** The captured part, and the visible page itself with its pinch-zoom scale. */
export interface Area extends Rect { view: { width: number; height: number; scale: number } }
export type FromBitmap = (data: Buffer, size: { width: number; height: number }) => Promise<ImageLike>;

const DOM_MS = 20_000;
const ATTEMPTS = 3;
/** CSS px around a field: rounding, focus rings. */
const PAD = 3;
/** Fields this close between the two readings stayed where they were (less than PAD). */
const STILL = 1.5;
const MAX_COVERED = 400;
const FRAMES = new Set(['iframe', 'frame', 'fencedframe', 'object', 'embed']);
const NO_TEXT = /^(?:hidden|submit|button|checkbox|radio|file|image|reset)$/;
const FIELD_ROLE = /^(?:textbox|searchbox|combobox|spinbutton)\b/;
const SECRET_AUTOCOMPLETE = /cc-|one-time-code|-password/i;
const SECRET_KEY = /card.?number|cc.?num|cvc|cvv|csc|security.?code|exp.?date|expiry|expiration/i;

const tag = (node: DomNode) => (node.localName || node.nodeName).toLowerCase();

function attributes(node: DomNode): Map<string, string> {
  const out = new Map<string, string>();
  const list = node.attributes ?? [];
  for (let n = 0; n + 1 < list.length; n += 2) out.set(list[n]!.toLowerCase(), list[n + 1]!);
  return out;
}

const textOf = (node: DomNode): string => (node.nodeType === 3 ? node.nodeValue ?? '' : (node.children ?? []).map(textOf).join(''));

/**
 * The backend node ids to cover, all of them in the main frame's document (its shadow roots included): secret fields,
 * and frame elements that hold one or cannot be read. `typed`: a `secret://` step typed a code in this tab, so four to ten
 * number fields of one kind in a frame or shadow root count as its boxes even when they do not say they take one digit.
 */
export function coveredNodes(document: DomNode, typed = false): number[] {
  const out: number[] = [];
  /** One tree scope (a document or a shadow root): ids and labels count inside it only. */
  const scope = (root: DomNode, found: number[]): void => {
    const ids = new Map<string, DomNode>();
    const labels = new Map<string, string>();
    const index = (node: DomNode): void => {
      if (node.nodeType === 1) {
        const a = attributes(node);
        const id = a.get('id');
        if (id && !ids.has(id)) ids.set(id, node);
        const target = tag(node) === 'label' ? a.get('for') : undefined;
        if (target) labels.set(target, `${labels.get(target) ?? ''} ${textOf(node)}`);
      }
      node.children?.forEach(index);
    };
    index(root);

    const secret = (name: string, a: Map<string, string>, wrapping: string): boolean => {
      const control = name === 'input' || name === 'textarea' || name === 'select';
      const editable = a.has('contenteditable') && a.get('contenteditable') !== 'false';
      if (!control && !editable && !FIELD_ROLE.test(a.get('role') ?? '')) return false;
      const type = (a.get('type') ?? '').toLowerCase();
      if (name === 'input' && NO_TEXT.test(type)) return false;
      if (type === 'password' || SECRET_AUTOCOMPLETE.test(a.get('autocomplete') ?? '')) return true;
      const keys = [a.get('name'), a.get('id'), a.get('data-elements-stable-field-name')];
      if (keys.some((key) => key && SECRET_KEY.test(key))) return true;
      const by = (a.get('aria-labelledby') ?? '').split(/\s+/).map((id) => { const node = ids.get(id); return node ? textOf(node) : ''; });
      const said = [...keys, a.get('aria-label'), a.get('placeholder'), a.get('title'), labels.get(a.get('id') ?? ''), wrapping, ...by];
      return said.some((part) => isSecretLabel(part?.replace(/\s+/g, ' ')));
    };

    interface Box1 { id: number; secret: boolean; one: boolean; digit: boolean; kind: string }
    const runs: Box1[][] = [[]];
    const boxed = (name: string, a: Map<string, string>, id: number, hidden: boolean): void => {
      if (name !== 'input' && name !== 'textarea' && name !== 'select') return;
      const type = (a.get('type') ?? 'text').toLowerCase();
      if (NO_TEXT.test(type)) return;
      const box: Box1 = { id, secret: hidden, one: a.get('maxlength') === '1', kind: `${name}|${type}|${a.get('class') ?? ''}`,
        digit: /^(?:tel|number)$/.test(type) || /numeric|decimal/i.test(a.get('inputmode') ?? '') || /\\d|0-9/.test(a.get('pattern') ?? '') };
      const last = runs[runs.length - 1]!;
      const before = last[last.length - 1];
      const joined = !before || ((before.one || before.secret) && (box.one || box.secret)) || (typed && root !== document && before.digit && box.digit && before.kind === box.kind);
      if (joined) last.push(box); else runs.push([box]);
    };
    const isCode = (run: Box1[]): boolean => (run.some((box) => box.secret)
      ? run.length >= 3 && run.length <= 12 && run.some((box) => box.one)
      : root !== document && run.length >= 4 && run.length <= 10 && run.some((box) => box.digit)); // the page itself: codes.ts, which sees a grid's rows

    const walk = (node: DomNode, wrapping: string): void => {
      let label = wrapping;
      if (node.nodeType === 1) {
        const name = tag(node);
        const a = attributes(node);
        if (name === 'label') label = textOf(node);
        if (FRAMES.has(name)) {
          if (node.contentDocument) {
            const inside: number[] = [];
            scope(node.contentDocument, inside);
            if (inside.length) found.push(node.backendNodeId);
          } else {
            // an <object> or <embed> without an address shows nothing foreign; a picture or a PDF holds no page field
            const foreign = name !== 'object' && name !== 'embed' ? true : Boolean(a.get('data') ?? a.get('src')) && !/^(?:image\/|application\/pdf$)/i.test(a.get('type') ?? '');
            if (foreign) found.push(node.backendNodeId);
          }
        } else {
          const hidden = secret(name, a, label);
          if (hidden) found.push(node.backendNodeId);
          boxed(name, a, node.backendNodeId, hidden);
        }
        for (const shadow of node.shadowRoots ?? []) if (shadow.shadowRootType !== 'user-agent') scope(shadow, found);
      }
      for (const child of node.children ?? []) walk(child, label);
    };
    walk(root, '');
    for (const box of runs.filter(isCode).flat()) if (!box.secret) found.push(box.id);
  };
  scope(document, out);
  return out;
}

/** Where the covered elements are now (viewport CSS px); an element that is not rendered has no box. */
async function measure(tab: SideTab): Promise<Box[]> {
  let document: DomNode | undefined;
  try {
    document = (await tab.cdp.send('DOM.getDocument', { depth: -1, pierce: true }, DOM_MS) as { root?: DomNode }).root;
  } finally {
    void tab.cdp.send('DOM.disable').catch(() => {}); // no stream of DOM events afterwards; backend node ids stay
  }
  if (!document) throw new Error('the page gave no document');
  const own = await hiddenNodes(tab);
  if (own.missed) throw new Error('a field went away');
  const ids = [...new Set([...coveredNodes(document, tab.hidden.known().length > 0), ...own.ids])];
  if (!ids.length) return [];
  if (ids.length > MAX_COVERED) throw new Error(`more than ${MAX_COVERED} fields and frames to cover`);
  const executionContextId = await tab.cdp.world();
  const objectGroup = 'wf-side-cover';
  try {
    const boxes: Box[] = [];
    for (const backendNodeId of ids) {
      const node = await tab.cdp.send('DOM.resolveNode', { backendNodeId, executionContextId, objectGroup }) as { object?: { objectId?: string } };
      if (!node.object?.objectId) throw new Error('a field could not be reached');
      const rects = await tab.cdp.callOn<unknown>(node.object.objectId, 'function () { return this.nodeType === 3 ? [] : Array.from(this.getClientRects(), (r) => [r.left, r.top, r.right, r.bottom]); }');
      if (!Array.isArray(rects)) throw new Error('a field could not be placed');
      for (const rect of rects as unknown[]) {
        if (!Array.isArray(rect) || rect.length !== 4 || !rect.every((n) => Number.isFinite(n))) throw new Error('a field could not be placed');
        const [left, top, right, bottom] = rect as [number, number, number, number];
        if (right > left && bottom > top) boxes.push({ left, top, right, bottom });
      }
    }
    return boxes;
  } finally {
    void tab.cdp.send('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {});
  }
}

/** The boxes (padded) that reach into the captured area. */
function within(boxes: Box[], area: Area): Box[] {
  return boxes.map((b) => ({ left: b.left - PAD, top: b.top - PAD, right: b.right + PAD, bottom: b.bottom + PAD }))
    .filter((b) => b.right > area.x && b.left < area.x + area.width && b.bottom > area.y && b.top < area.y + area.height);
}

function same(a: Box[], b: Box[]): boolean {
  return a.length === b.length && a.every((box, n) => (['left', 'top', 'right', 'bottom'] as const).every((side) => Math.abs(box[side] - b[n]![side]) < STILL));
}

const refusal = (why: string) => new SideError(`No screenshot: ${why}, so password and payment fields could not be painted over. Use snapshot or the page text instead, or try again when the page has settled.`);

/**
 * `capture`'s picture with the boxes it needs painted over. The fields are read before and after: both must agree (same
 * document, same places). `capture(true)` must deliver a picture of exactly the asked area.
 */
export async function coveredPicture<T>(tab: SideTab, area: Area, capture: (cover: boolean) => Promise<T>): Promise<{ picture: T; boxes: Box[] }> {
  const read = async (): Promise<Box[]> => {
    const found = await measure(tab).catch((error: unknown) => { throw refusal(`the page's fields could not be checked (${(error instanceof Error ? error.message : String(error)).slice(0, 160)})`); });
    if (!found.length) return [];
    const { width, height, scale } = area.view;
    if (!(width > 0 && height > 0)) throw refusal('the size of the visible page is unknown');
    if (Math.abs(scale - 1) > 0.001) throw refusal('the page is pinch-zoomed');
    return within(found, area);
  };
  let before = await read();
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const doc = tab.doc;
    const picture = await capture(before.length > 0);
    const after = await read();
    if (tab.doc === doc && same(before, after)) return { picture, boxes: after };
    before = after;
  }
  throw refusal('its fields kept moving or changing');
}

/** Black over `boxes` in a BGRA bitmap of `size` that shows `area` (every pixel a box touches). */
export function paintBoxes(bitmap: Uint8Array, size: { width: number; height: number }, area: Rect, boxes: readonly Box[]): void {
  const sx = size.width / area.width, sy = size.height / area.height;
  for (const box of boxes) {
    const left = Math.max(0, Math.floor((box.left - area.x) * sx)), right = Math.min(size.width, Math.ceil((box.right - area.x) * sx));
    const top = Math.max(0, Math.floor((box.top - area.y) * sy)), bottom = Math.min(size.height, Math.ceil((box.bottom - area.y) * sy));
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const at = (y * size.width + x) * 4;
        bitmap[at] = 0; bitmap[at + 1] = 0; bitmap[at + 2] = 0; bitmap[at + 3] = 255;
      }
    }
  }
}

export const electronBitmap: FromBitmap = async (data, size) => {
  const { nativeImage } = await import('electron'); // loaded here: unit tests import this file without Electron
  return nativeImage.createFromBitmap(data, size);
};

/** A new image with the boxes painted over; refuses when the picture's pixels cannot be reached. */
export async function paintOver(image: ImageLike & { toBitmap?(): Uint8Array }, area: Rect, boxes: readonly Box[], fromBitmap: FromBitmap): Promise<ImageLike> {
  const size = image.getSize();
  const pixels = image.toBitmap?.();
  if (!pixels || !(area.width > 0 && area.height > 0) || pixels.length !== size.width * size.height * 4) throw refusal('the picture\'s pixels could not be reached');
  const bitmap = Buffer.from(pixels);
  paintBoxes(bitmap, size, area, boxes);
  const painted = await fromBitmap(bitmap, size);
  if (painted.isEmpty()) throw refusal('the painted picture could not be made');
  return painted;
}
