// Drawings in a docx, the new kind (w:drawing) and the old one (w:pict, w:object): pictures, text boxes, shapes with words, charts
// and diagrams. A shape without words is decoration and is left out; everything that says something is kept.
// Owns: reading those elements into pictures and boxes. Never: draws a shape, or decodes a picture.

import { hexColour, paragraph, safeLink, type Box, type Line, type Picture } from '../model.ts';
import { chartBlocks, diagramBlocks } from './charts.ts';
import type { Open, Story } from './story.ts';
import { at, elems, first, kid, points, type Elem } from './xml-tree.ts';

const emu = (raw: string | undefined): number | undefined => { const size = points(raw, 12_700); return size !== undefined && size > 0 && size < 10_000 ? size : undefined; };

/** What a drawing says about its size and place; `scale`: how much a group shrinks what is in it. */
interface Frame { width?: number; height?: number; scale: number; alone: boolean; side?: 'left' | 'right'; alt?: string; link?: string }

export function drawingInto(of: Elem, story: Story, open: Open): void {
  if (of.name !== 'w:drawing') { oldInto(of, story, open, {}); return; }
  for (const one of elems(of)) {
    if (one.name !== 'wp:inline' && one.name !== 'wp:anchor') continue;
    const extent = kid(one, 'wp:extent');
    const about = kid(one, 'wp:docPr');
    const link = at(first(about, 'a:hlinkClick'), 'r:id');
    const frame: Frame = { width: emu(at(extent, 'cx')), height: emu(at(extent, 'cy')), scale: 1, alone: true, alt: (at(about, 'descr') || at(about, 'title') || '').slice(0, 1_000) || undefined, link: link === undefined ? undefined : safeLink(story.part.links.get(link)) };
    if (one.name === 'wp:anchor') frame.side = sideOf(one, frame.width ?? 0, story.shared.doc.width ?? 450);
    shapes(first(one, 'a:graphicData'), frame, story, open);
  }
}

/** Which side a picture stands at when text flows beside it. */
function sideOf(anchor: Elem, width: number, page: number): 'left' | 'right' | undefined {
  if (!kid(anchor, 'wp:wrapSquare') && !kid(anchor, 'wp:wrapTight') && !kid(anchor, 'wp:wrapThrough')) return undefined;
  if (width > page * 0.7) return undefined;
  const place = kid(anchor, 'wp:positionH');
  const align = textOf(kid(place, 'wp:align'));
  if (align) return /right|outside/.test(align) ? 'right' : align === 'center' ? undefined : 'left';
  const offset = points(textOf(kid(place, 'wp:posOffset')), 12_700) ?? 0;
  return offset + width / 2 > page / 2 ? 'right' : 'left';
}

const textOf = (of: Elem | undefined): string => (of?.kids ?? []).filter((one) => typeof one === 'string').join('').trim();

function shapes(of: Elem | undefined, frame: Frame, story: Story, open: Open): void {
  for (const one of elems(of)) {
    switch (one.name) {
      case 'pic:pic': picture(one, frame, story, open); break;
      case 'wps:wsp': shape(one, frame, story, open); break;
      case 'wpg:wgp': case 'wpg:grpSp': case 'wpc:wpc': {
        const form = kid(kid(one, 'wpg:grpSpPr'), 'a:xfrm');
        const outer = emu(at(kid(form, 'a:ext'), 'cx'));
        const inner = emu(at(kid(form, 'a:chExt'), 'cx'));
        shapes(one, { ...frame, alone: false, scale: outer && inner ? frame.scale * Math.min(100, Math.max(0.01, outer / inner)) : frame.scale }, story, open);
        break;
      }
      case 'c:chart': case 'dgm:relIds': {
        const target = story.part.files.get(at(one, one.name === 'c:chart' ? 'r:id' : 'r:dm') ?? '');
        const box: Box = { kind: 'box', blocks: [], width: frame.width, edge: { width: 0.75, colour: '#bfbfbf', style: 'solid' } };
        const { shared } = story;
        shared.made++;
        open.boxes.push(box);
        shared.later.push(async () => {
          const xml = target ? await shared.zip.text(target).catch(() => undefined) : undefined;
          box.blocks = one.name === 'c:chart' ? chartBlocks(xml) : diagramBlocks(xml);
          if (!box.blocks.length) box.blocks = [paragraph([{ kind: 'picture', picture: { width: frame.width, height: frame.height, alt: frame.alt } }])];
        });
        break;
      }
      default: shapes(one, frame, story, open);
    }
  }
}

function picture(pic: Elem, frame: Frame, story: Story, open: Open): void {
  const form = kid(pic, 'pic:spPr');
  const extent = kid(kid(form, 'a:xfrm'), 'a:ext');
  const own = (name: string): number | undefined => { const size = emu(at(extent, name)); return size === undefined ? undefined : size * frame.scale; };
  const out: Picture = { width: frame.alone ? frame.width : own('cx'), height: frame.alone ? frame.height : own('cy') };
  const alt = frame.alt ?? at(kid(kid(pic, 'pic:nvPicPr'), 'pic:cNvPr'), 'descr');
  if (alt) out.alt = alt.slice(0, 1_000);
  if (frame.side) out.side = frame.side;
  const cut = first(pic, 'a:srcRect');
  if (cut) {
    const share = (name: string): number => { const raw = Number(at(cut, name) ?? 0) / 100_000; return raw > 0 && raw < 1 ? raw : 0; };
    const crop = { left: share('l'), top: share('t'), right: share('r'), bottom: share('b') };
    if (crop.left + crop.right < 0.95 && crop.top + crop.bottom < 0.95 && crop.left + crop.right + crop.top + crop.bottom > 0) out.crop = crop;
  }
  if (at(kid(form, 'a:prstGeom'), 'prst') === 'ellipse') out.round = true;
  load(out, at(first(pic, 'a:blip'), 'r:embed'), story);
  story.put(open, { kind: 'picture', picture: out, link: frame.link });
}

/** The picture's bytes come later; one that is only named by an address stays a quiet place, nothing is fetched. */
function load(into: Picture, id: string | undefined, story: Story): void {
  const target = story.part.files.get(id ?? '');
  if (target) story.shared.later.push(async () => { into.blob = await story.shared.picture(target); });
}

function shape(wsp: Elem, frame: Frame, story: Story, open: Open): void {
  const { theme } = story.shared;
  const text = first(kid(wsp, 'wps:txbx'), 'w:txbxContent');
  if (!text) return;
  const form = kid(wsp, 'wps:spPr');
  const style = kid(wsp, 'wps:style');
  const drawn = kid(form, 'a:ln');
  const bare = kid(form, 'a:noFill') !== undefined;
  const bareLine = !drawn || kid(drawn, 'a:noFill') !== undefined;
  const colour = bareLine ? undefined : theme.drawn(kid(drawn, 'a:solidFill')) ?? theme.drawn(kid(style, 'a:lnRef'));
  box(text, story, open, {
    width: frame.alone ? frame.width : undefined, side: frame.side,
    ground: bare ? undefined : theme.drawn(kid(form, 'a:solidFill')) ?? theme.drawn(kid(style, 'a:fillRef')),
    edge: colour ? { width: Math.min(6, Math.max(0.5, emu(at(drawn, 'w')) ?? 0.75)), colour, style: 'solid' } : undefined,
    ink: theme.drawn(kid(style, 'a:fontRef')),
  });
}

function box(text: Elem, story: Story, open: Open, about: { width?: number; side?: 'left' | 'right'; ground?: string; edge?: Line; ink?: string }): void {
  const run = about.ink && about.ink !== '#000000' && about.ground ? { ...open.setting.run, colour: about.ink } : open.setting.run;
  const blocks = story.inner(text, { run, para: {}, depth: open.setting.depth + 1, margin: open.setting.margin });
  if (!blocks.some((block) => block.kind !== 'paragraph' || block.inlines.length > 0)) return;
  const out: Box = { kind: 'box', blocks };
  if (about.width) out.width = about.width;
  if (about.side) out.side = about.side;
  if (about.ground && about.ground !== '#ffffff') out.ground = about.ground;
  if (about.edge) out.edge = about.edge;
  open.boxes.push(out);
}

/** "width:120pt;height:40pt" → its lengths; anything else in it is left alone. */
function sizeIn(style: string | undefined, name: string): number | undefined {
  for (const part of (style ?? '').slice(0, 2_000).split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0 && part.slice(0, colon).trim().toLowerCase() === name) { const size = points(part.slice(colon + 1), 1); return size !== undefined && size > 0 && size < 10_000 ? size : undefined; }
  }
  return undefined;
}

function oldInto(of: Elem, story: Story, open: Open, around: { width?: number; height?: number }): void {
  for (const one of elems(of)) {
    const style = at(one, 'style');
    const size = { width: sizeIn(style, 'width') ?? around.width, height: sizeIn(style, 'height') ?? around.height };
    if (one.name === 'v:imagedata') {
      const out: Picture = { ...around };
      const alt = at(one, 'o:title');
      if (alt) out.alt = alt.slice(0, 1_000);
      load(out, at(one, 'r:id'), story);
      story.put(open, { kind: 'picture', picture: out });
    } else if (one.name === 'v:textpath') { // a watermark or a word drawn as a picture
      const words = at(one, 'string')?.trim();
      if (words) story.text(open, words, { colour: '#7f7f7f', size: 18 });
    } else if (one.name === 'w:txbxContent') {
      const ground = hexColour(at(of, 'fillcolor')?.split(' ')[0]);
      box(one, story, open, { width: around.width, ground });
    } else if (at(one, 'o:hr') !== undefined) open.boxes.push(paragraph([], { edges: { bottom: { width: 0.75, colour: '#a0a0a0', style: 'solid' } } }));
    else if (one.name === 'v:textbox') { const text = first(one, 'w:txbxContent'); if (text) box(text, story, open, { width: around.width, ground: hexColour(at(of, 'fillcolor')?.split(' ')[0]) }); }
    else if (one.name === 'v:shapetype') continue; // only a pattern other shapes refer to
    else oldInto(one, story, open, size);
  }
}
