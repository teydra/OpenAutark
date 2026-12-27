// One slide as a picture made of its things (24.12.2026). It is always laid out at its own size, a point as a pixel, and then scaled
// as a whole to the width it gets: so every line breaks at the same word on a phone and on a wide screen, and a zoom never lays
// anything out again.
// Owns: shapes, pictures, tables and groups on that surface. Never: reads a file, or knows whether the slide is large or small.

import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Icon } from '../../../lib/ui.tsx';
import { BlobImage } from '../Parsed.tsx';
import { ChartDrawing } from './ChartDrawing.tsx';
import { Live } from './live.ts';
import { backgroundOf, colorCss, gradientEnds, pictureStyle, px } from './looks.ts';
import type { Box, Cell, Deck, Fill, Line, LineEnd, Shape, Slide } from './model.ts';
import { Lines, SlideText, useFit } from './SlideText.tsx';

type Kind<K extends Shape['kind']> = Extract<Shape, { kind: K }>;
type Pictures = Pick<Deck, 'picture'>;

let made = 0;
/** A name no other drawing on the page has: gradients and arrow heads are found by it. */
const useName = (): string => useMemo(() => `slides-${++made}`, []);

const placeOf = ({ x, y, w, h, turn }: Box): Record<string, string> => ({ left: px(x), top: px(y), width: px(w), height: px(h), ...(turn ? { transform: `rotate(${Math.round(turn * 100) / 100}deg)` } : {}) });

/** A quiet place for what a page cannot draw. */
function Gap({ w, h, alt }: { w: number; h: number; alt: string | undefined }) {
  const size = Math.max(8, Math.min(40, Math.min(w, h) * 0.4));
  return <div class="slides-gap" title={alt}>{Math.min(w, h) >= 10 && <Icon name="image" size={size} />}</div>;
}

/** A picture out of the file, cut as the file says, in a box of `w` × `h`. */
function Picture({ fill, deck, w, h, alt }: { fill: Extract<Fill, { kind: 'picture' }>; deck: Pictures; w: number; h: number; alt?: string | undefined }) {
  const [blob, setBlob] = useState<Blob | null | undefined>(fill.part ? undefined : null);
  useEffect(() => {
    let alive = true;
    deck.picture(fill.part).then((one) => { if (alive) setBlob(one); }, () => { if (alive) setBlob(null); });
    return () => { alive = false; };
  }, [fill.part]);
  if (blob === undefined) return null;
  if (!blob) return <Gap w={w} h={h} alt={alt} />;
  const style: Record<string, string> = pictureStyle(fill.crop);
  if (fill.cover) style.objectFit = 'cover';
  if (fill.alpha < 1) style.opacity = String(fill.alpha);
  return <BlobImage blob={blob} alt={alt ?? ''} style={style} onError={() => setBlob(null)} />;
}

/** Each head in a field of 10 × 10 that points to the right, and where in it the line ends. */
const HEADS: Record<LineEnd, { path: string; at: number }> = {
  triangle: { path: 'M0 0L10 5L0 10z', at: 6 },
  open: { path: 'M1 1L9 5L1 9', at: 8 },
  oval: { path: 'M0 5a5 5 0 0 1 10 0a5 5 0 0 1 -10 0z', at: 5 },
  diamond: { path: 'M5 0L10 5L5 10L0 5z', at: 5 },
};

function Head({ id, end, line }: { id: string; end: LineEnd; line: Line }) {
  const size = 3 * Math.max(1, 2 / Math.max(0.25, line.width)); // a thin line's arrow does not shrink with it
  const color = colorCss({ color: line.color, alpha: 1 });
  return (
    <marker id={id} viewBox="0 0 10 10" refX={HEADS[end].at} refY="5" markerWidth={size} markerHeight={size} orient="auto-start-reverse">
      {end === 'open' ? <path d={HEADS.open.path} fill="none" stroke={color} stroke-width="2" /> : <path d={HEADS[end].path} fill={color} stroke="none" />}
    </marker>
  );
}

/** The outline of a shape, filled and drawn; a picture lies in its own layer below (Drawn). */
function Outline({ shape }: { shape: Kind<'shape'> }) {
  const name = useName();
  const { box: { w, h }, fill, line, path } = shape;
  let paint = 'none';
  let gradient: ComponentChildren = null;
  if (fill?.kind === 'color') paint = colorCss(fill);
  if (fill?.kind === 'gradient') {
    paint = `url(#${name}-fill)`;
    const stops = fill.stops.map((stop, at) => <stop key={at} offset={Math.max(0, Math.min(1, stop.at))} stop-color={colorCss({ color: stop.color, alpha: 1 })} stop-opacity={stop.alpha} />);
    gradient = fill.round
      ? <radialGradient id={`${name}-fill`} cx="0.5" cy="0.5" r="0.7071">{stops}</radialGradient>
      : <linearGradient id={`${name}-fill`} gradientUnits="userSpaceOnUse" {...gradientEnds(w, h, fill.angle)}>{stops}</linearGradient>;
  }
  const width = line ? Math.max(0.5, line.width) : 0;
  return (
    <svg width={Math.max(1, w)} height={Math.max(1, h)} aria-hidden="true">
      {(gradient || line?.start || line?.end) && (
        <defs>
          {gradient}
          {line?.start && <Head id={`${name}-start`} end={line.start} line={line} />}
          {line?.end && <Head id={`${name}-end`} end={line.end} line={line} />}
        </defs>
      )}
      <path
        d={path} fill={shape.open ? 'none' : paint} fill-rule="evenodd"
        {...(line ? {
          stroke: colorCss({ color: line.color, alpha: 1 }), 'stroke-opacity': line.alpha, 'stroke-width': width,
          ...(line.dash ? { 'stroke-dasharray': line.dash.map((one) => one * width).join(' ') } : {}),
          ...(line.start ? { 'marker-start': `url(#${name}-start)` } : {}), ...(line.end ? { 'marker-end': `url(#${name}-end)` } : {}),
        } : {})}
      />
    </svg>
  );
}

function Drawn({ shape, deck }: { shape: Kind<'shape'>; deck: Pictures }) {
  const live = useContext(Live);
  const { box, fill, line, text, shadow, media, link } = shape;
  const { w, h, flipX, flipY } = box;
  const look: Record<string, string> = {};
  if (flipX || flipY) look.transform = `scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})`;
  if (shadow && (fill || line)) look.filter = `drop-shadow(${px(shadow.x)} ${px(shadow.y)} ${px(shadow.blur / 2)} ${colorCss(shadow)})`;
  return (
    <div class="slides-shape" style={placeOf(box)}>
      {(fill || line) && (
        <div class="slides-look" style={look}>
          {fill?.kind === 'picture' && <div class="slides-picture" style={{ clipPath: `path("${shape.path}")` }}><Picture fill={fill} deck={deck} w={w} h={h} alt={shape.alt} /></div>}
          {(line || fill?.kind !== 'picture') && <Outline shape={shape} />}
        </div>
      )}
      {text && <SlideText text={text} w={w} h={h} over={flipY} />}
      {link && live && <a class="slides-cover" href={link} target="_blank" rel="noreferrer noopener" aria-label={shape.alt || 'Open link'} />}
      {media && (live
        ? <button type="button" class="slides-cover slides-play" aria-label={shape.alt ? `Play ${shape.alt}` : 'Play'} onClick={() => live.play(media)}><PlaySign w={w} h={h} /></button>
        : <span class="slides-cover slides-play"><PlaySign w={w} h={h} /></span>)}
    </div>
  );
}

const PlaySign = ({ w, h }: { w: number; h: number }) => {
  const size = Math.max(16, Math.min(72, Math.min(w, h) * 0.5));
  return <span style={{ width: px(size), height: px(size) }}><Icon name="play" size={size * 0.5} /></span>;
};

const borderOf = (line: Line | null | undefined): string => (line ? `${px(Math.max(0.5, line.width))} ${line.dash ? 'dashed' : 'solid'} ${colorCss(line)}` : 'none');

function OneCell({ cell }: { cell: Cell }) {
  const { text, fill, lines } = cell;
  const style: Record<string, string> = {
    padding: `${px(text.pad[1])} ${px(text.pad[2])} ${px(text.pad[3])} ${px(text.pad[0])}`, verticalAlign: text.anchor,
    borderLeft: borderOf(lines[0]), borderTop: borderOf(lines[1]), borderRight: borderOf(lines[2]), borderBottom: borderOf(lines[3]),
  };
  const back = backgroundOf(fill);
  if (back) style.background = back;
  if (text.turn) { style.writingMode = 'vertical-rl'; if (text.turn === 270) style.textOrientation = 'mixed'; }
  return (
    <td colSpan={cell.across} rowSpan={cell.down} style={style}>
      {text.turn === 270 ? <div class="slides-up"><Lines text={text} /></div> : <Lines text={text} />}
    </td>
  );
}

function Table({ shape }: { shape: Kind<'table'> }) {
  const table = useRef<HTMLTableElement>(null);
  const high = shape.rows.reduce((sum, row) => sum + row.height, 0);
  useFit(table, Math.max(high, shape.box.h), 0.6, true);
  return (
    <div class="slides-shape" style={placeOf(shape.box)}>
      <table class="slides-table" ref={table} style={{ width: px(shape.columns.reduce((sum, one) => sum + one, 0)) }} aria-label={shape.alt}>
        <colgroup>{shape.columns.map((one, at) => <col key={at} style={{ width: px(one) }} />)}</colgroup>
        <tbody>{shape.rows.map((row, at) => <tr key={at} style={{ height: px(row.height) }}>{row.cells.map((cell, place) => <OneCell key={place} cell={cell} />)}</tr>)}</tbody>
      </table>
    </div>
  );
}

const draw = (shape: Shape, deck: Pictures, at: number): ComponentChildren => {
  switch (shape.kind) {
    case 'shape': return <Drawn key={at} shape={shape} deck={deck} />;
    case 'table': return <Table key={at} shape={shape} />;
    case 'chart': return <div key={at} class="slides-shape" style={placeOf(shape.box)}><ChartDrawing chart={shape.chart} text={shape.text} w={shape.box.w} h={shape.box.h} alt={shape.alt} /></div>;
    case 'group': return <div key={at} class="slides-shape" style={placeOf(shape.box)}>{shape.shapes.map((one, place) => draw(one, deck, place))}</div>;
  }
};

/** The slide at its own size; the element around it scales it (--slide-scale). */
export function SlideDrawing({ deck, slide }: { deck: Deck; slide: Slide }) {
  const { width, height } = deck;
  return useMemo(() => (
    <div class="slides-surface" style={{ width: px(width), height: px(height), background: backgroundOf(slide.ground) ?? '#ffffff' }}>
      {slide.ground?.kind === 'picture' && <div class="slides-ground"><Picture fill={slide.ground} deck={deck} w={width} h={height} /></div>}
      {slide.shapes.map((shape, at) => draw(shape, deck, at))}
    </div>
  ), [deck, slide]);
}
