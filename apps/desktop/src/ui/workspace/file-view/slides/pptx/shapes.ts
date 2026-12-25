// The things on a slide, in their order and at their place (24.12.2026). A placeholder takes from the layout, then from the master
// what it does not say itself: place, outline, fill, line and letters. Groups are measured in their own units; turned and
// mirrored ones are settled here, so that the drawing only turns.
// Owns: p:spTree (and a diagram's dsp:spTree) to shapes. Never: reads a part of the file itself (deck.ts), or draws.

import { NO_CROP, SLIDE_LIMITS } from '../model.ts';
import type { Box, Chart, Fill, Room, Shape, TextBody } from '../model.ts';
import { outline, wordsRoom } from '../outline.ts';
import { down, find, flag, get, kid, num, safeLink, wordsOf } from '../tree.ts';
import type { El, Rels } from '../tree.ts';
import { freehand } from './freehand.ts';
import { EMU, fillOf, lineOf, paintOf, pictureFill, shadowOf, themeFill, themeLine } from './look.ts';
import type { Look } from './look.ts';
import { tableOf } from './table.ts';
import { textOf } from './text.ts';
import type { TextBase, TextSource } from './text.ts';

/** A placeholder of a layout or master. */
export interface Holder { kind: string; idx: string; el: El }

export interface Scene {
  look: Look;
  rels: Rels;
  /** The placeholders of the layout, then of the master; none for what stands on the layout or master itself. */
  behind: readonly Holder[][];
  /** The master's p:txStyles and the deck's p:defaultTextStyle. */
  styles: El | undefined;
  defaults: El | undefined;
  tables: El | undefined;
  ground: Fill | null;
  number: number;
  room: Room;
  /** The words of shapes that have no place anywhere. */
  loose: string[];
  /** What stands in parts of its own. */
  chart(part: string): Promise<Chart | null>;
  diagram(rels: El, scene: Scene): Promise<{ tree: El | undefined; rels: Rels; words: string[] }>;
}

/** From a group's units to points on its surface. */
interface Space { ox: number; oy: number; sx: number; sy: number }
export const PAGE: Space = { ox: 0, oy: 0, sx: 1 / EMU, sy: 1 / EMU };

const FAR = 200_000; // points; beyond it a place is nonsense
const near = (value: number): number => (Number.isFinite(value) ? Math.max(-FAR, Math.min(FAR, value)) : 0);

const nvOf = (el: El): El | undefined => el.kids.find((one) => /^nv[A-Z]/.test(one.name));
const placeholderOf = (el: El): El | undefined => down(nvOf(el), 'nvPr', 'ph');
const kindOf = (type: string | undefined): string => (type === 'title' || type === 'ctrTitle' ? 'title' : type === 'dt' || type === 'ftr' || type === 'sldNum' || type === 'hdr' ? type : 'body');

export function holdersOf(root: El | undefined): Holder[] {
  const out: Holder[] = [];
  const walk = (tree: El | undefined, depth: number): void => {
    for (const el of tree?.kids ?? []) {
      const ph = placeholderOf(el);
      if (ph) out.push({ kind: kindOf(get(ph, 'type')), idx: get(ph, 'idx') ?? '', el });
      else if (el.name === 'grpSp' && depth < 4) walk(el, depth + 1);
    }
  };
  walk(down(root, 'cSld', 'spTree'), 0);
  return out;
}

/** The placeholders a shape takes from: the layout's by its number or kind, then the master's by kind. */
function behindOf(ph: El | undefined, scene: Scene): El[] {
  if (!ph) return [];
  const [layout = [], master = []] = scene.behind;
  const kind = kindOf(get(ph, 'type'));
  const idx = get(ph, 'idx') ?? '';
  const first = layout.find((one) => one.idx === idx && one.kind === kind) ?? (idx ? layout.find((one) => one.idx === idx) : undefined) ?? layout.find((one) => one.kind === kind);
  const second = master.find((one) => one.kind === (first?.kind ?? kind));
  return [first?.el, second?.el].filter((one) => one !== undefined);
}

function boxOf(xfrm: El | undefined, space: Space): Box | null {
  const [off, ext] = [kid(xfrm, 'off'), kid(xfrm, 'ext')];
  if (!off || !ext) return null;
  const [w, h] = [Math.abs(num(ext, 'cx') ?? 0), Math.abs(num(ext, 'cy') ?? 0)];
  const turn = (((num(xfrm, 'rot') ?? 0) / 60_000) % 360 + 360) % 360;
  // A shape lying on its side is stretched by its group along its own other side.
  const side = (turn > 45 && turn < 135) || (turn > 225 && turn < 315);
  const [width, height] = [near(w * (side ? space.sy : space.sx)), near(h * (side ? space.sx : space.sy))];
  const [cx, cy] = [((num(off, 'x') ?? 0) + w / 2 - space.ox) * space.sx, ((num(off, 'y') ?? 0) + h / 2 - space.oy) * space.sy];
  return { x: near(cx - width / 2), y: near(cy - height / 2), w: width, h: height, turn, flipX: flag(xfrm, 'flipH') ?? false, flipY: flag(xfrm, 'flipV') ?? false };
}

/** What lies in a mirrored group, as seen in the mirror; words stay readable, as in PowerPoint. */
function mirror(shapes: Shape[], w: number, h: number, flipX: boolean, flipY: boolean): void {
  if (!flipX && !flipY) return;
  for (const shape of shapes) {
    const { box } = shape;
    if (flipX) box.x = w - box.x - box.w;
    if (flipY) box.y = h - box.y - box.h;
    if (flipX !== flipY) box.turn = (360 - box.turn) % 360;
    if (shape.kind === 'group') mirror(shape.shapes, box.w, box.h, flipX, flipY);
    else { box.flipX = box.flipX !== flipX; box.flipY = box.flipY !== flipY; }
  }
}

function handles(geom: El | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const gd of kid(geom, 'avLst')?.kids ?? []) {
    const value = Number((get(gd, 'fmla') ?? '').replace('val ', ''));
    if (Number.isFinite(value)) out.set(get(gd, 'name') ?? '', value);
  }
  return out;
}

function textFrom(scene: Scene, holders: El[], el: El, ph: El | undefined): Omit<TextSource, 'bodies' | 'lists'> & { lists: (El | undefined)[]; bodies: (El | undefined)[] } {
  const bodies = [el, ...holders].map((one) => kid(one, 'txBody'));
  const kind = ph && kindOf(get(ph, 'type'));
  const masters = kind === 'title' ? [kid(scene.styles, 'titleStyle')] : kind === 'body' ? [kid(scene.styles, 'bodyStyle')] : ph ? [kid(scene.styles, 'otherStyle')] : [];
  const ref = down(el, 'style', 'fontRef');
  const base: TextBase = {};
  const paint = paintOf(ref, scene.look);
  if (paint) base.paint = paint;
  if (ref && !ph) base.font = get(ref, 'idx') === 'major' ? scene.look.theme.major : scene.look.theme.minor;
  return {
    look: scene.look, rels: scene.rels, number: scene.number, room: scene.room, base,
    bodies: bodies.map((one) => kid(one, 'bodyPr')),
    lists: [...bodies.map((one) => kid(one, 'lstStyle')), ...masters, scene.defaults, ...(ph ? [] : [kid(scene.styles, 'otherStyle')])],
  };
}

const extra = (text: TextBody | undefined, more: readonly number[]): TextBody | undefined => {
  if (text) for (const at of [0, 1, 2, 3]) text.pad[at] = text.pad[at]! + (more[at] ?? 0);
  return text;
};

/** A shape with everything it takes from behind it. */
function drawn(el: El, space: Space, scene: Scene, groupFill: Fill | null): Shape | null {
  const ph = placeholderOf(el);
  const holders = behindOf(ph, scene);
  const own = kid(el, 'spPr');
  const looks = [own, ...holders.map((one) => kid(one, 'spPr'))];
  const from = textFrom(scene, holders, el, ph);
  const box = looks.map((one) => boxOf(kid(one, 'xfrm'), space)).find((one) => one !== null);
  if (!box) {
    const lines = textOf(kid(el, 'txBody'), from)?.paragraphs.map((one) => one.runs.map((run) => run.text).join('')) ?? [];
    scene.loose.push(...lines);
    return null;
  }
  const geom = looks.map((one) => kid(one, 'custGeom') ?? kid(one, 'prstGeom')).find((one) => one !== undefined);
  const name = get(geom, 'prst') ?? (el.name === 'cxnSp' ? 'line' : 'rect');
  const adj = handles(geom);
  const { path, open } = geom?.name === 'custGeom' ? freehand(geom, box.w, box.h) : outline(name, box.w, box.h, adj);
  const style = kid(el, 'style');
  const [fillRef, lnRef] = [kid(style, 'fillRef'), kid(style, 'lnRef')];
  const line = lineOf([...looks.map((one) => kid(one, 'ln')), themeLine(lnRef, scene.look)], scene.look, scene.rels, paintOf(lnRef, scene.look));

  let fill: Fill | null = null;
  let media: string | undefined;
  if (el.name === 'pic') {
    fill = pictureFill(kid(el, 'blipFill'), scene.rels) ?? { kind: 'picture', part: '', crop: NO_CROP, cover: false, alpha: 1 };
    const nvPr = kid(nvOf(el), 'nvPr');
    const [embedded, linked] = [find(kid(nvPr, 'extLst'), 'media'), kid(nvPr, 'videoFile') ?? kid(nvPr, 'audioFile')];
    const rel = scene.rels.get(get(embedded, 'r:embed') ?? '') ?? scene.rels.get(get(linked, 'r:link') ?? '');
    if (rel && !rel.web) media = rel.target;
  } else if (!open) {
    const said = kid(own, 'grpFill') ? groupFill : flag(el, 'useBgFill') ? scene.ground : looks.map((one) => fillOf(one, scene.look, scene.rels)).find((one) => one !== undefined);
    fill = said === undefined ? themeFill(fillRef, scene.look) ?? null : said;
  }

  // Words stand in their own part of an outline: inside an ellipse, beside an arrow's head; a diagram names that part itself.
  const inner = boxOf(kid(el, 'txXfrm'), space);
  const text = extra(textOf(kid(el, 'txBody'), from), inner ? [inner.x - box.x, inner.y - box.y, box.x + box.w - inner.x - inner.w, box.y + box.h - inner.y - inner.h] : geom?.name === 'custGeom' ? [] : wordsRoom(name, box.w, box.h, adj));
  if (!fill && !line && !text) return null;
  const about = kid(nvOf(el), 'cNvPr');
  const shape: Shape = { kind: 'shape', box, path, open, fill, line };
  if (text) shape.text = text;
  if (media) shape.media = media;
  const shadow = shadowOf(own, kid(style, 'effectRef'), scene.look);
  if (shadow) shape.shadow = shadow;
  const rel = scene.rels.get(get(kid(about, 'hlinkClick'), 'r:id') ?? '');
  const link = rel?.web ? safeLink(rel.target) : undefined;
  if (link) shape.link = link;
  const alt = get(about, 'descr');
  if (alt) shape.alt = alt.slice(0, 500);
  return shape;
}

/** A quiet place for what cannot be drawn. */
const quiet = (box: Box): Shape => ({ kind: 'shape', box, ...outline('rect', box.w, box.h), fill: { kind: 'picture', part: '', crop: NO_CROP, cover: false, alpha: 1 }, line: null });

/** Plain lines as a p:txBody would hold them. */
const bodyOf = (lines: string[]): El => {
  const el = (name: string, kids: El[], text = ''): El => ({ name, attrs: '', kids, text });
  return el('txBody', lines.map((line) => el('p', [el('r', [el('t', [el('', [], line)])])])));
};

/** Words in the place of something nothing here can draw. */
function wordsShape(box: Box, lines: string[], scene: Scene): Shape | null {
  const none: El = { name: 'bodyPr', attrs: '', text: '', kids: [{ name: 'normAutofit', attrs: '', kids: [], text: '' }] };
  const text = textOf(bodyOf(lines), { look: scene.look, rels: scene.rels, number: scene.number, room: scene.room, lists: [scene.defaults], bodies: [none] });
  return text ? { kind: 'shape', box, ...outline('rect', box.w, box.h), fill: null, line: null, text } : null;
}

async function framed(el: El, space: Space, scene: Scene, depth: number): Promise<Shape | null> {
  const holders = behindOf(placeholderOf(el), scene);
  const box = [boxOf(kid(el, 'xfrm'), space), ...holders.map((one) => boxOf(down(one, 'spPr', 'xfrm'), space))].find((one) => one !== null);
  const data = down(el, 'graphic', 'graphicData');
  if (!box || !data) return null;
  const alt = get(kid(nvOf(el), 'cNvPr'), 'descr')?.slice(0, 500);
  const named = (shape: Shape | null): Shape | null => { if (shape && alt) shape.alt = alt; return shape; };

  const table = kid(data, 'tbl');
  if (table) {
    const source = textFrom(scene, [], el, undefined);
    return named({ kind: 'table', box, ...tableOf(table, { ...source, tables: scene.tables }, space.sx * EMU, space.sy * EMU) });
  }
  const chartPart = scene.rels.get(get(kid(data, 'chart'), 'r:id') ?? '')?.target;
  if (chartPart) {
    const chart = await scene.chart(chartPart).catch(() => null);
    if (chart) {
      const run = textOf(bodyOf(['x']), textFrom(scene, [], el, undefined))?.paragraphs[0]?.runs[0];
      if (run) return named({ kind: 'chart', box, chart, text: { ...run, text: '', size: Math.min(run.size, 12) } });
    }
    return named(quiet(box));
  }
  const ids = kid(data, 'relIds');
  if (ids) {
    const diagram = await scene.diagram(ids, scene).catch(() => ({ tree: undefined, rels: new Map(), words: [] }));
    const shapes = diagram.tree ? await shapesOf(diagram.tree, { ...space, ox: 0, oy: 0 }, { ...scene, rels: diagram.rels, behind: [] }, null, depth + 1) : [];
    return named(shapes.length ? { kind: 'group', box, shapes } : wordsShape(box, diagram.words, scene) ?? quiet(box));
  }
  // An embedded document: the picture its program left of it.
  const picture = find(data, 'pic');
  const shape = picture && drawn(picture, space, scene, null);
  if (shape) return named({ ...shape, box });
  const words = wordsOf(data).trim();
  return named(wordsShape(box, [words], scene) ?? quiet(box));
}

async function grouped(el: El, space: Space, scene: Scene, groupFill: Fill | null, depth: number): Promise<Shape | null> {
  const pr = kid(el, 'grpSpPr');
  const xfrm = kid(pr, 'xfrm');
  const fill = kid(pr, 'grpFill') ? groupFill : fillOf(pr, scene.look, scene.rels) ?? null;
  const box = boxOf(xfrm, space);
  if (!box) {
    const shapes = await shapesOf(el, space, scene, fill, depth + 1);
    return shapes.length ? { kind: 'group', box: { x: 0, y: 0, w: 0, h: 0, turn: 0, flipX: false, flipY: false }, shapes } : null;
  }
  const [off, ext] = [kid(xfrm, 'chOff') ?? kid(xfrm, 'off'), kid(xfrm, 'chExt') ?? kid(xfrm, 'ext')];
  const [cw, ch] = [num(ext, 'cx') || 0, num(ext, 'cy') || 0];
  const inner: Space = { ox: num(off, 'x') ?? 0, oy: num(off, 'y') ?? 0, sx: cw ? box.w / cw : space.sx, sy: ch ? box.h / ch : space.sy };
  const shapes = await shapesOf(el, inner, scene, fill, depth + 1);
  mirror(shapes, box.w, box.h, box.flipX, box.flipY);
  return shapes.length ? { kind: 'group', box: { ...box, flipX: false, flipY: false }, shapes } : null;
}

/** Everything in a p:spTree or p:grpSp. On a layout or master (`scene.behind` empty and `sheet`) placeholders are only patterns and stay out. */
export async function shapesOf(tree: El | undefined, space: Space, scene: Scene, groupFill: Fill | null = null, depth = 0, sheet = false): Promise<Shape[]> {
  const out: Shape[] = [];
  if (depth > SLIDE_LIMITS.depth) { scene.room.left = true; return out; }
  for (const el of tree?.kids ?? []) {
    if (scene.room.shapes <= 0) { scene.room.left = true; break; }
    if (el.name === 'AlternateContent') {
      // The simpler form is made for readers like this one.
      const [newer, simple] = [kid(el, 'Choice'), kid(el, 'Fallback')];
      // … only a newer chart's says no more than that the program is too old; its numbers are in the other one.
      const own = !simple?.kids.length || get(down(newer, 'graphicFrame', 'graphic', 'graphicData'), 'uri')?.endsWith('/chartex');
      out.push(...await shapesOf(own ? newer : simple, space, scene, groupFill, depth + 1, sheet));
      continue;
    }
    if (!/^(sp|pic|cxnSp|graphicFrame|grpSp)$/.test(el.name)) continue;
    if (flag(kid(nvOf(el), 'cNvPr'), 'hidden') || (sheet && placeholderOf(el))) continue;
    scene.room.shapes--;
    const shape = el.name === 'grpSp' ? await grouped(el, space, scene, groupFill, depth) : el.name === 'graphicFrame' ? await framed(el, space, scene, depth) : drawn(el, space, scene, groupFill);
    if (shape) out.push(shape);
  }
  return out;
}
