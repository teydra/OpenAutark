// The things on an OpenDocument slide, in their order and at their place (24.12.2026). Unlike in PowerPoint's files every shape
// carries its own place, also one from a layout, and groups only hold together: what is in them counts from the slide's corner.
// Owns: the elements of a draw:page (and of a master page) to shapes. Never: reads a part of the file itself (deck.ts), or draws.

import { NO_CROP, SLIDE_LIMITS } from '../model.ts';
import type { Box, Fill, Room, Shape, TextBody } from '../model.ts';
import { outline } from '../outline.ts';
import { mediaType } from '../pictures.ts';
import type { Shelf } from '../pictures.ts';
import { down, find, get, kid, kidsOf, safeLink, wordsOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { chartOf } from './chart.ts';
import { clipOf, cropOf, sizeOf } from './clip.ts';
import { autoOn, fillOf, inFile, lineOf, shadowOf, toneOf } from './look.ts';
import { connected, lineBox, outlineOf, placeOf } from './place.ts';
import { said, share } from './styles.ts';
import type { Chain, Styles } from './styles.ts';
import { tableOf } from './table.ts';
import { linesOf, textOf } from './text.ts';
import type { TextSource } from './text.ts';

export interface Scene {
  styles: Styles;
  shelf: Shelf;
  /** What stands for "black, or white on something dark" on the bare slide. */
  auto: string;
  number: number;
  fields: TextSource['fields'];
  room: Room;
  /** The words of shapes that have no place. */
  loose: string[];
  /** On a master page: which of its fields this slide shows ("footer", "page-number" …); its other placeholders are only patterns. */
  shows?: ReadonlySet<string>;
  /** The content of a document inside this one, by its folder. */
  inner(folder: string): Promise<El | undefined>;
}

const SHAPES = new Set(['rect', 'circle', 'ellipse', 'line', 'measure', 'connector', 'polygon', 'polyline', 'path', 'regular-polygon', 'caption', 'custom-shape', 'frame', 'scene']);
const NOTHING: Fill = { kind: 'picture', part: '', crop: NO_CROP, cover: false, alpha: 1 };
/** Pictures a browser never draws; a file often holds a second one beside them. */
const STRANGE = /\.(emf|wmf|svm|eps|pict?|met|pdf)$/i;

/** A quiet place for what cannot be drawn. */
const quiet = (box: Box): Shape => ({ kind: 'shape', box, ...outline('rect', box.w, box.h), fill: NOTHING, line: null });

const textEl = (lines: string[]): El => ({ name: 'text-box', attrs: '', text: '', kids: lines.map((line) => ({ name: 'p', attrs: '', text: '', kids: [{ name: '', attrs: '', kids: [], text: line }] })) });

function words(box: Box, lines: string[], from: TextSource): Shape | null {
  const text = textOf(textEl(lines.slice(0, 200)), from);
  if (!text) return null;
  text.fits = true;
  return { kind: 'shape', box, ...outline('rect', box.w, box.h), fill: null, line: null, text };
}

async function pictured(frame: El, box: Box, chain: Chain, scene: Scene): Promise<Fill | undefined> {
  const all = kidsOf(frame, 'image').map((one) => inFile(get(one, 'xlink:href'))).filter((one) => one !== undefined);
  const part = all.find((one) => !STRANGE.test(one)) ?? all[0];
  if (!part) return undefined;
  const of = (name: string): string | undefined => said(chain, 'graphic-properties', name);
  const clip = clipOf(of('fo:clip'));
  const crop = clip ? cropOf(clip, await sizeOf(await scene.shelf.picture(part).catch(() => null))) : NO_CROP;
  const mirror = of('style:mirror') ?? '';
  if (mirror.includes('horizontal')) box.flipX = !box.flipX;
  if (mirror.includes('vertical')) box.flipY = !box.flipY;
  return { kind: 'picture', part, crop, cover: false, alpha: Math.max(0, Math.min(1, share(of('draw:image-opacity')) ?? 1)) };
}

/** A document inside this one: a chart, a formula, or whatever its program left a picture of. */
async function embedded(frame: El, object: El, box: Box, from: TextSource, chain: Chain, scene: Scene): Promise<Shape> {
  const folder = inFile(get(object, 'xlink:href'))?.replace(/\/$/, '');
  const root = folder && object.name === 'object' ? await scene.inner(folder).catch(() => undefined) : undefined;
  const chart = root && chartOf(root);
  if (chart) {
    const run = textOf(textEl(['x']), { ...from, chain: scene.styles.usual('graphic') })?.paragraphs[0]?.runs[0];
    if (run) return { kind: 'chart', box, chart, text: { ...run, text: '', size: 10 } };
  }
  const formula = wordsOf(find(root, 'annotation')).trim();
  const picture = await pictured(frame, box, chain, scene);
  const drawn = picture?.kind === 'picture' && await scene.shelf.picture(picture.part).catch(() => null);
  if (!drawn) {
    const shape = words(box, formula ? [formula] : linesOf(kid(root, 'body')), from);
    if (shape) return shape;
  }
  return { ...quiet(box), ...(picture ? { fill: picture } : {}) } as Shape;
}

function linkOf(el: El): string | undefined {
  for (const one of kid(el, 'event-listeners')?.kids ?? []) {
    const link = one.name === 'event-listener' ? safeLink(get(one, 'xlink:href')) : undefined;
    if (link) return link;
  }
  return undefined;
}

const roomier = (text: TextBody, more: readonly number[]): TextBody => {
  for (const at of [0, 1, 2, 3]) text.pad[at] = text.pad[at]! + (more[at] ?? 0);
  return text;
};

async function drawn(el: El, scene: Scene, link: string | undefined): Promise<Shape | null> {
  const { styles, room } = scene;
  const named = get(el, 'presentation:style-name');
  const family = named === undefined ? 'graphic' : 'presentation';
  const chain: Chain = [...styles.chain(family, named ?? get(el, 'draw:style-name')), ...styles.usual('graphic')];
  const from: TextSource = { styles, chain, auto: scene.auto, number: scene.number, fields: scene.fields, room };
  const straight = el.name === 'line' || el.name === 'measure' || el.name === 'connector';
  let box = straight ? lineBox(el) : placeOf(el);
  if (!box) {
    scene.loose.push(...linesOf(el).filter((line) => line.trim()));
    return null;
  }

  if (el.name === 'frame') {
    const table = kid(el, 'table');
    if (table) {
      const { columns, rows } = tableOf(table, from, box);
      return rows.length && columns.length ? { kind: 'table', box, columns, rows } : null;
    }
    const plugin = kid(el, 'plugin');
    const object = plugin ? undefined : kid(el, 'object') ?? kid(el, 'object-ole');
    if (object) return embedded(el, object, box, from, chain, scene);
    const picture = await pictured(el, box, chain, scene);
    const media = plugin && inFile(get(plugin, 'xlink:href'));
    const back = said(chain, 'graphic-properties', 'draw:fill') === undefined ? null : fillOf(chain, styles) ?? null;
    const fill = picture ?? (plugin || kid(el, 'image') || kid(el, 'applet') || kid(el, 'floating-frame') ? NOTHING : back);
    const tone = picture ? undefined : toneOf(back);
    const text = textOf(kid(el, 'text-box') ?? kidsOf(el, 'image').find((one) => kid(one, 'p') ?? kid(one, 'list')), tone ? { ...from, auto: autoOn(tone) } : from);
    const line = lineOf(chain, styles, false);
    if (!fill && !line && !text) return null;
    const shape: Shape = { kind: 'shape', box, ...outline('rect', box.w, box.h), fill, line };
    if (text) shape.text = text;
    if (media && mediaType(media)) shape.media = media;
    const shadow = shadowOf(chain);
    if (shadow) shape.shadow = shadow;
    if (link) shape.link = link;
    return shape;
  }
  if (el.name === 'scene') return quiet(box);

  let shaped = { ...outline('line', box.w, box.h), room: [0, 0, 0, 0] as [number, number, number, number] };
  if (el.name === 'connector') ({ shaped, box } = connected(el, box));
  else if (!straight) shaped = outlineOf(el, box, chain);
  const fill = shaped.open || straight ? null : fillOf(chain, styles) ?? null;
  const line = lineOf(chain, styles, true);
  const tone = toneOf(fill);
  const text = textOf(el, tone ? { ...from, auto: autoOn(tone) } : from, 'shape');
  if (!fill && !line && !text) return null;
  const shape: Shape = { kind: 'shape', box, path: shaped.path, open: shaped.open, fill, line };
  if (text) {
    // Turned words of a shape say so beside its outline, counted the other way round.
    const turn = Math.round((((-(Number(get(kid(el, 'enhanced-geometry'), 'draw:text-rotate-angle')) || 0)) % 360) + 360) % 360);
    if (turn === 90 || turn === 270) text.turn = turn;
    shape.text = roomier(text, shaped.room);
  }
  const shadow = shadowOf(chain);
  if (shadow) shape.shadow = shadow;
  if (link) shape.link = link;
  return shape;
}

/** Everything on a page, groups opened. */
export async function shapesOf(page: El | undefined, scene: Scene, link?: string, depth = 0): Promise<Shape[]> {
  const out: Shape[] = [];
  if (depth > SLIDE_LIMITS.depth) { scene.room.left = true; return out; }
  for (const el of page?.kids ?? []) {
    if (scene.room.shapes <= 0) { scene.room.left = true; break; }
    if (el.name === 'g' || el.name === 'a') {
      out.push(...await shapesOf(el, scene, (el.name === 'a' ? safeLink(get(el, 'xlink:href')) : linkOf(el)) ?? link, depth + 1));
      continue;
    }
    const kind = get(el, 'presentation:class');
    const shown = get(el, 'draw:display');
    if (!SHAPES.has(el.name) || get(el, 'presentation:placeholder') === 'true' || shown === 'none' || shown === 'printer') continue;
    if (scene.shows && kind && !scene.shows.has(kind)) continue;
    scene.room.shapes--;
    const shape = await drawn(el, scene, linkOf(el) ?? link);
    if (!shape) continue;
    const alt = (wordsOf(kid(el, 'title')) || wordsOf(kid(el, 'desc'))).trim();
    if (alt) shape.alt = alt.slice(0, 500);
    out.push(shape);
  }
  return out;
}

/** The speaker's notes of a page. */
export const notesOf = (page: El): string[] => kidsOf(kid(page, 'notes'), 'frame').filter((one) => get(one, 'presentation:class') === 'notes' && get(one, 'presentation:placeholder') !== 'true').flatMap((one) => linesOf(down(one, 'text-box')));
