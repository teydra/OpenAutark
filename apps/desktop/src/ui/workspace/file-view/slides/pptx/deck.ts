// A PowerPoint file (24.12.2026): which slides it has and in what order, and each slide together with the layout, the master and
// the theme behind it. Those are kept once read, since a deck of a hundred slides stands on two or three of them; a slide itself
// is read when somebody comes near it.
// Owns: the parts of the package and how they hang together. Never: what a shape, a text or a colour is (shapes.ts, text.ts, look.ts).

import type { Zip } from '../../unzip.ts';
import { CannotShow } from '../../view-file.ts';
import { SLIDE_LIMITS, roomOf } from '../model.ts';
import type { Deck, Slide } from '../model.ts';
import type { Shelf } from '../pictures.ts';
import { down, find, flag, get, kid, kidsOf, num, relOf, relsOf, treeOf, wordsOf } from '../tree.ts';
import type { El, Rels } from '../tree.ts';
import { chartOf } from './chart.ts';
import { EMU, groundOf, mapOf, themeOf } from './look.ts';
import type { Look, Theme } from './look.ts';
import { PAGE, holdersOf, shapesOf } from './shapes.ts';
import type { Holder, Scene } from './shapes.ts';

interface Part { root: El; rels: Rels; cut: boolean }
/** A layout or a master. */
interface Sheet extends Part { holders: Holder[] }

const DAMAGED = 'The file is damaged.';

/** The lines of a text, as plain words. */
function linesOf(body: El | undefined): string[] {
  const out: string[] = [];
  for (const p of kidsOf(body, 'p')) {
    let line = '';
    for (const one of p.kids) line += one.name === 'br' ? '\n' : one.name === 'r' || one.name === 'fld' ? wordsOf(kid(one, 't')) : '';
    out.push(...line.split('\n'));
  }
  while (out.length && !out[0]!.trim()) out.shift();
  while (out.length && !out[out.length - 1]!.trim()) out.pop();
  return out;
}

class PptxDeck {
  readonly #zip: Zip;
  readonly #defaults: El | undefined;
  readonly #tables: El | undefined;
  readonly #sheets = new Map<string, Promise<Sheet | undefined>>();
  readonly #themes = new Map<string, Promise<Theme>>();

  constructor(zip: Zip, defaults: El | undefined, tables: El | undefined) { this.#zip = zip; this.#defaults = defaults; this.#tables = tables; }

  async part(name: string | undefined): Promise<Part | undefined> {
    const xml = name && await this.#zip.text(name);
    if (!xml) return undefined;
    const { root, cut } = treeOf(xml);
    return { root, cut, rels: await relsOf(this.#zip, name) };
  }

  #sheet(name: string | undefined): Promise<Sheet | undefined> {
    if (!name) return Promise.resolve(undefined);
    let sheet = this.#sheets.get(name);
    if (!sheet) this.#sheets.set(name, sheet = this.part(name).then((part) => part && { ...part, holders: holdersOf(part.root) }));
    return sheet;
  }

  #theme(name: string | undefined): Promise<Theme> {
    let theme = this.#themes.get(name ?? '');
    if (!theme) this.#themes.set(name ?? '', theme = this.part(name).then((part) => themeOf(part?.root, part?.rels ?? new Map())));
    return theme;
  }

  /** What a diagram (SmartArt) was last drawn as, and its words for a file without that drawing. */
  async #diagram(ids: El, scene: Scene): Promise<{ tree: El | undefined; rels: Rels; words: string[] }> {
    const data = await this.part(scene.rels.get(get(ids, 'r:dm') ?? '')?.target);
    const named = scene.rels.get(get(find(data?.root, 'dataModelExt'), 'relId') ?? '')?.target ?? relOf(scene.rels, 'diagramDrawing');
    const drawing = await this.part(named);
    const words = kidsOf(kid(data?.root, 'ptLst'), 'pt').flatMap((pt) => linesOf(kid(pt, 't'))).filter((line) => line.trim());
    return { tree: kid(drawing?.root, 'spTree'), rels: drawing?.rels ?? new Map(), words };
  }

  async #notes(rels: Rels): Promise<string[]> {
    const notes = await this.part(relOf(rels, 'notesSlide'));
    const body = holdersOf(notes?.root).find((one) => one.kind === 'body' && get(find(one.el, 'ph'), 'type') === 'body');
    return linesOf(kid(body?.el, 'txBody'));
  }

  async slide(name: string | undefined, number: number): Promise<Slide> {
    const slide = await this.part(name);
    if (!slide) throw new CannotShow(DAMAGED);
    const layout = await this.#sheet(relOf(slide.rels, 'slideLayout'));
    const master = await this.#sheet(layout && relOf(layout.rels, 'slideMaster'));
    const own = [slide, layout].map((one) => down(one?.root, 'clrMapOvr', 'overrideClrMapping')).find((one) => one !== undefined);
    const look: Look = { theme: await this.#theme(master && relOf(master.rels, 'theme')), map: mapOf(own ?? kid(master?.root, 'clrMap')) };

    let ground = groundOf(slide.root, look, slide.rels);
    for (const one of [layout, master]) if (ground === undefined && one) ground = groundOf(one.root, look, one.rels);
    const room = roomOf(slide.cut);
    const scene: Scene = {
      look, rels: slide.rels, behind: [layout?.holders ?? [], master?.holders ?? []], styles: kid(master?.root, 'txStyles'), defaults: this.#defaults, tables: this.#tables,
      ground: ground ?? null, number, room, loose: [],
      chart: async (part) => { const chart = await this.part(part); return chart ? chartOf(chart.root, look) : null; },
      diagram: (ids, at) => this.#diagram(ids, at),
    };
    const treeIn = (part: Part): El | undefined => down(part.root, 'cSld', 'spTree');
    const shapes = [];
    // What stands on the master and the layout lies under the slide's own things, unless one of them says no.
    if (layout && flag(slide.root, 'showMasterSp') !== false) {
      if (master && flag(layout.root, 'showMasterSp') !== false) shapes.push(...await shapesOf(treeIn(master), PAGE, { ...scene, rels: master.rels, behind: [] }, null, 0, true));
      shapes.push(...await shapesOf(treeIn(layout), PAGE, { ...scene, rels: layout.rels, behind: [] }, null, 0, true));
    }
    shapes.push(...await shapesOf(treeIn(slide), PAGE, scene));
    return { number, hidden: flag(slide.root, 'show') === false, ground: ground ?? { kind: 'color', color: '#ffffff', alpha: 1 }, shapes, words: scene.loose, notes: await this.#notes(slide.rels).catch(() => []), left: room.left };
  }
}

export async function readPptx(zip: Zip, shelf: Shelf): Promise<Deck> {
  const name = await zip.main('ppt/presentation.xml');
  const [xml, rels] = [await zip.text(name), await relsOf(zip, name)];
  if (!xml) throw new CannotShow(DAMAGED);
  const { root } = treeOf(xml);
  const styles = await zip.text(relOf(rels, 'tableStyles') ?? '');
  const size = kid(root, 'sldSz');
  const points = (value: number | undefined, usual: number): number => Math.max(20, Math.min(10_000, (value || usual) / EMU));
  const all = kidsOf(kid(root, 'sldIdLst'), 'sldId').map((one) => rels.get(get(one, 'r:id') ?? '')?.target);
  const parts = all.slice(0, SLIDE_LIMITS.slides);
  const first = num(root, 'firstSlideNum') ?? 1;
  const deck = new PptxDeck(zip, kid(root, 'defaultTextStyle'), styles ? treeOf(styles).root : undefined);
  const slides = new Map<number, Promise<Slide>>();
  return {
    width: points(num(size, 'cx'), 9_144_000), height: points(num(size, 'cy'), 6_858_000), count: parts.length, more: all.length - parts.length,
    slide: (index) => {
      let slide = slides.get(index);
      if (!slide) slides.set(index, slide = deck.slide(parts[index], first + index));
      return slide;
    },
    ...shelf,
  };
}
