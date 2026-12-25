// An OpenDocument presentation (24.12.2026). All slides stand in one part, the master pages in another. A slide names its master,
// which lends it the size, the ground and what stands on every slide; footer, date and number are drawn only where the slide asks.
// Owns: the parts of the package and how they hang together. Never: what a shape, a text or a colour is (shapes.ts, text.ts, look.ts).

import type { Zip } from '../../unzip.ts';
import { CannotShow } from '../../view-file.ts';
import { SLIDE_LIMITS, roomOf } from '../model.ts';
import type { Deck, Fill, Shape, Slide } from '../model.ts';
import type { Shelf } from '../pictures.ts';
import { down, get, kid, kidsOf, treeOf, wordsOf } from '../tree.ts';
import type { El } from '../tree.ts';
import { autoOn, fillOf, toneOf } from './look.ts';
import { notesOf, shapesOf } from './shapes.ts';
import type { Scene } from './shapes.ts';
import { Styles, points, said } from './styles.ts';

const NODES = 1_000_000; // here one part holds every slide
const PAGE = 'drawing-page-properties';
const WHITE: Fill = { kind: 'color', color: '#ffffff', alpha: 1 };

/** How often `<draw:page ` stands in the text: the slides, also those beyond the limit. */
function pagesIn(xml: string): number {
  let count = 0;
  for (let at = xml.indexOf('<draw:page '); at >= 0; at = xml.indexOf('<draw:page ', at + 11)) count++;
  return count;
}

export async function readOdp(zip: Zip, shelf: Shelf): Promise<Deck> {
  if ((await zip.text('META-INF/manifest.xml'))?.includes('encryption-data')) throw new CannotShow('It is protected with a password.');
  const [xml, common] = [await zip.text('content.xml'), await zip.text('styles.xml')];
  if (!xml) throw new CannotShow('The file is damaged.');
  const { root, cut } = treeOf(xml, NODES);
  const sheet = common ? treeOf(common).root : undefined;
  const usual = kid(sheet, 'styles');
  const fonts = [kid(root, 'font-face-decls'), kid(sheet, 'font-face-decls')];
  const own = new Styles([kid(root, 'automatic-styles'), usual], fonts);
  const behind = new Styles([kid(sheet, 'automatic-styles'), usual], fonts);

  const body = down(root, 'body', 'presentation');
  if (!body) throw new CannotShow('There are no slides in it.');
  const all = kidsOf(body, 'page');
  const pages = all.slice(0, SLIDE_LIMITS.slides);
  const masters = kidsOf(kid(sheet, 'master-styles'), 'master-page');
  const masterOf = (page: El | undefined): El | undefined => masters.find((one) => get(one, 'style:name') === get(page, 'draw:master-page-name')) ?? masters[0];

  const paper = kid(behind.named('page-layout', get(masterOf(pages[0]), 'style:page-layout-name')), 'page-layout-properties');
  const size = (name: string, normal: number): number => Math.max(20, Math.min(10_000, points(get(paper, name)) || normal));

  /** The text a slide has chosen for its footer, header or date. */
  const chosen = (page: El, kind: 'footer' | 'header' | 'date-time'): string => {
    const name = get(page, `presentation:use-${kind}-name`);
    const decl = name === undefined ? undefined : kidsOf(body, `${kind}-decl`).find((one) => get(one, 'presentation:name') === name);
    return wordsOf(decl).trim() || (kind === 'date-time' && get(decl, 'presentation:source') === 'current-date' ? new Date().toLocaleDateString() : '');
  };
  const inner = async (folder: string): Promise<El | undefined> => { const text = await zip.text(`${folder}/content.xml`); return text ? treeOf(text).root : undefined; };

  const read = async (index: number): Promise<Slide> => {
    const page = pages[index];
    if (!page) throw new CannotShow('The file is damaged.');
    const number = index + 1;
    const master = masterOf(page);
    const [look, base] = [own.chain('drawing-page', get(page, 'draw:style-name')), behind.chain('drawing-page', get(master, 'draw:style-name'))];
    const rule = (name: string): string | undefined => said(look, PAGE, name);
    const under = rule('presentation:background-visible') === 'false' ? undefined
      : fillOf(base, behind, PAGE) ?? fillOf(behind.chain('presentation', `${get(master, 'style:name')}-background`), behind);
    const ground = fillOf(look, own, PAGE) ?? under ?? WHITE;
    const tone = toneOf(ground);
    const room = roomOf(cut && index === pages.length - 1);
    const scene: Scene = {
      styles: own, shelf, auto: tone ? autoOn(tone) : '#000000', number, room, loose: [], inner,
      fields: { footer: chosen(page, 'footer'), header: chosen(page, 'header'), date: chosen(page, 'date-time') },
    };
    const shapes: Shape[] = [];
    if (rule('presentation:background-objects-visible') !== 'false') {
      const shows = new Set(['footer', 'header', 'page-number', 'date-time'].filter((kind) => rule(`presentation:display-${kind}`) === 'true'));
      shapes.push(...await shapesOf(master, { ...scene, styles: behind, shows, loose: [] }));
    }
    shapes.push(...await shapesOf(page, scene));
    return { number, hidden: rule('presentation:visibility') === 'hidden', ground, shapes, words: scene.loose, notes: notesOf(page), left: room.left };
  };

  const slides = new Map<number, Promise<Slide>>();
  return {
    width: size('fo:page-width', 793.7), height: size('fo:page-height', 446.5), count: pages.length, more: Math.max(0, (cut ? pagesIn(xml) : all.length) - pages.length),
    slide: (index) => {
      let slide = slides.get(index);
      if (!slide) slides.set(index, slide = read(index));
      return slide;
    },
    ...shelf,
  };
}
