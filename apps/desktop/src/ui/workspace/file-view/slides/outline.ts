// The outlines of the shapes people use, as SVG paths (24.12.2026). Office names about 190; the ones here are what decks are made
// of, and any other becomes its rectangle, which keeps its colour and its words in their place. Handles ("adj") move a corner or
// an arrow's head as in the file. Freehand shapes bring their own path (pptx/freehand.ts).
// Owns: name and size in, path out. Never: places, fills or draws.

export interface Outline { path: string; open: boolean }

const n = (value: number): string => String(Math.round(value * 100) / 100);
/** A closed polygon through x, y, x, y, … */
export const polygon = (...at: number[]): string => {
  let out = '';
  for (let i = 0; i < at.length; i += 2) out += `${i ? 'L' : 'M'}${n(at[i]!)} ${n(at[i + 1]!)}`;
  return `${out}Z`;
};
const steps = (...at: number[]): string => polygon(...at).slice(0, -1);
const oval = (x: number, y: number, rx: number, ry: number, way: 0 | 1 = 1): string => `M${n(x - rx)} ${n(y)}A${n(rx)} ${n(ry)} 0 1 ${way} ${n(x + rx)} ${n(y)}A${n(rx)} ${n(ry)} 0 1 ${way} ${n(x - rx)} ${n(y)}Z`;

/** A rectangle whose corners are rounded (above 0) or cut (below 0) by so much: top left, top right, bottom right, bottom left. */
export function corners(w: number, h: number, tl: number, tr: number, br: number, bl: number): string {
  const most = Math.min(w, h) / 2;
  const to = (size: number, x: number, y: number): string => {
    const r = Math.min(Math.abs(size), most);
    return !r ? '' : size > 0 ? `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}` : `L${n(x)} ${n(y)}`;
  };
  const [a, b, c, d] = [tl, tr, br, bl].map((size) => Math.min(Math.abs(size), most)) as [number, number, number, number];
  return `M${n(a)} 0L${n(w - b)} 0${to(tr, w, b)}L${n(w)} ${n(h - c)}${to(br, w - c, h)}L${n(d)} ${n(h)}${to(bl, 0, h - d)}L0 ${n(a)}${to(tl, a, 0)}Z`;
}

/** A piece of the ellipse in the box from `from` over `sweep` degrees clockwise (0: to the right). */
function arc(w: number, h: number, from: number, sweep: number, end: 'open' | 'chord' | 'pie', thick = 0): string {
  const at = (angle: number, inner = 0): string => {
    const turn = (angle * Math.PI) / 180;
    return `${n(w / 2 + (w / 2 - inner) * Math.cos(turn))} ${n(h / 2 + (h / 2 - inner) * Math.sin(turn))}`;
  };
  const span = Math.min(359.9, Math.max(0, sweep));
  const large = span > 180 ? 1 : 0;
  const outer = `M${at(from)}A${n(w / 2)} ${n(h / 2)} 0 ${large} 1 ${at(from + span)}`;
  if (thick) return `${outer}L${at(from + span, thick)}A${n(Math.max(0, w / 2 - thick))} ${n(Math.max(0, h / 2 - thick))} 0 ${large} 0 ${at(from, thick)}Z`;
  return end === 'open' ? outer : end === 'chord' ? `${outer}Z` : `${outer}L${n(w / 2)} ${n(h / 2)}Z`;
}

function star(points: number, w: number, h: number, inner: number): string {
  const at: number[] = [];
  for (let i = 0; i < points * 2; i++) {
    const turn = (i * Math.PI) / points - Math.PI / 2;
    const far = i % 2 ? inner : 1;
    at.push(w / 2 + (w / 2) * far * Math.cos(turn), h / 2 + (h / 2) * far * Math.sin(turn));
  }
  return polygon(...at);
}

/** An arrow to the right: `body` the share of the height its shaft takes, `head` its head's length. */
const arrow = (w: number, h: number, body: number, head: number): string => {
  const y = (h * (1 - body)) / 2;
  const x = Math.max(0, w - head);
  return polygon(0, y, x, y, x, 0, w, h / 2, x, h, x, h - y, 0, h - y);
};
const both = (w: number, h: number, body: number, head: number): string => {
  const y = (h * (1 - body)) / 2;
  const x = Math.min(w / 2, head);
  return polygon(0, h / 2, x, 0, x, y, w - x, y, w - x, 0, w, h / 2, w - x, h, w - x, h - y, x, h - y, x, h);
};
/** A path drawn for a lying box, turned to stand: x and y change places, and `up` turns it over. */
const upright = (path: string, h: number, up: boolean): string => path.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_all, x: string, y: string) => `${y} ${n(up ? h - Number(x) : Number(x))}`);

const SAME: Record<string, string> = {
  flowChartProcess: 'rect', flowChartPredefinedProcess: 'rect', flowChartInternalStorage: 'rect', textBox: 'rect', textPlain: 'rect', actionButtonBlank: 'rect', flowChartAlternateProcess: 'roundRect',
  flowChartDecision: 'diamond', flowChartConnector: 'ellipse', flowChartOr: 'ellipse', flowChartSummingJunction: 'ellipse', flowChartExtract: 'triangle', flowChartPreparation: 'hexagon', lineInv: 'line', straightConnector1: 'line',
  notchedRightArrow: 'rightArrow', stripedRightArrow: 'rightArrow', rightArrowCallout: 'rightArrow', flowChartMagneticDisk: 'can', mathPlus: 'plus',
};

/** The outline of a shape by Office's name for it, in a box of w × h points; `adj` holds its handles as in the file (thousandths of a percent, or an angle's 60000ths). */
export function outline(name: string, w: number, h: number, adj: ReadonlyMap<string, number> = new Map()): Outline {
  const short = Math.min(w, h);
  const share = (key: string, usual: number): number => Math.max(-10, Math.min(10, (adj.get(key) ?? usual) / 100_000));
  const first = (usual: number): number => share(adj.has('adj') ? 'adj' : 'adj1', usual);
  const angle = (key: string, usual: number): number => (adj.get(key) ?? usual) / 60_000;
  const shape = (path: string): Outline => ({ path, open: false });
  const open = (path: string): Outline => ({ path, open: true });
  switch (SAME[name] ?? name) {
    case 'line': return open(steps(0, 0, w, h));
    case 'bentConnector2': return open(steps(0, 0, w, 0, w, h));
    case 'bentConnector3': return open(steps(0, 0, w * first(50_000), 0, w * first(50_000), h, w, h));
    case 'bentConnector4': return open(steps(0, 0, w * first(50_000), 0, w * first(50_000), h * share('adj2', 50_000), w, h * share('adj2', 50_000), w, h));
    case 'bentConnector5': return open(steps(0, 0, w * first(50_000), 0, w * first(50_000), h * share('adj2', 50_000), w * share('adj3', 50_000), h * share('adj2', 50_000), w * share('adj3', 50_000), h, w, h));
    case 'curvedConnector2': return open(`M0 0C${n(w / 2)} 0 ${n(w)} ${n(h / 2)} ${n(w)} ${n(h)}`);
    case 'curvedConnector3': case 'curvedConnector4': case 'curvedConnector5': return open(`M0 0C${n(w * first(50_000))} 0 ${n(w * first(50_000))} ${n(h)} ${n(w)} ${n(h)}`);
    case 'roundRect': { const r = short * Math.min(0.5, first(16_667)); return shape(corners(w, h, r, r, r, r)); }
    case 'flowChartTerminator': return shape(corners(w, h, short / 2, short / 2, short / 2, short / 2));
    case 'round1Rect': return shape(corners(w, h, 0, short * first(16_667), 0, 0));
    case 'round2SameRect': { const [top, foot] = [short * share('adj1', 16_667), short * share('adj2', 0)]; return shape(corners(w, h, top, top, foot, foot)); }
    case 'round2DiagRect': { const [a, b] = [short * share('adj1', 16_667), short * share('adj2', 0)]; return shape(corners(w, h, a, b, a, b)); }
    case 'snip1Rect': return shape(corners(w, h, 0, -short * first(16_667), 0, 0));
    case 'snip2SameRect': { const [top, foot] = [-short * share('adj1', 16_667), -short * share('adj2', 0)]; return shape(corners(w, h, top, top, foot, foot)); }
    case 'snip2DiagRect': { const [a, b] = [-short * share('adj1', 0), -short * share('adj2', 16_667)]; return shape(corners(w, h, a, b, a, b)); }
    case 'snipRoundRect': return shape(corners(w, h, short * share('adj1', 16_667), -short * share('adj2', 16_667), 0, 0));
    case 'octagon': { const cut = -short * first(29_289); return shape(corners(w, h, cut, cut, cut, cut)); }
    case 'plaque': { const cut = -short * first(16_667); return shape(corners(w, h, cut, cut, cut, cut)); }
    case 'foldedCorner': return shape(corners(w, h, 0, 0, -short * first(16_667), 0));
    case 'ellipse': return shape(oval(w / 2, h / 2, w / 2, h / 2));
    case 'donut': { const t = short * Math.min(0.5, first(25_000)); return shape(`${oval(w / 2, h / 2, w / 2, h / 2)}${oval(w / 2, h / 2, w / 2 - t, h / 2 - t, 0)}`); }
    case 'arc': { const from = angle('adj1', 16_200_000); return open(arc(w, h, from, (((angle('adj2', 0) - from) % 360) + 360) % 360, 'open')); }
    case 'chord': { const from = angle('adj1', 2_700_000); return shape(arc(w, h, from, (((angle('adj2', 16_200_000) - from) % 360) + 360) % 360, 'chord')); }
    case 'pie': { const from = angle('adj1', 0); return shape(arc(w, h, from, (((angle('adj2', 16_200_000) - from) % 360) + 360) % 360, 'pie')); }
    case 'blockArc': { const from = angle('adj1', 10_800_000); return shape(arc(w, h, from, (((angle('adj2', 0) - from) % 360) + 360) % 360, 'pie', short * Math.min(0.5, share('adj3', 25_000)))); }
    case 'triangle': return shape(polygon(w * first(50_000), 0, w, h, 0, h));
    case 'flowChartMerge': return shape(polygon(0, 0, w, 0, w / 2, h));
    case 'rtTriangle': return shape(polygon(0, 0, w, h, 0, h));
    case 'diamond': return shape(polygon(w / 2, 0, w, h / 2, w / 2, h, 0, h / 2));
    case 'parallelogram': { const lean = Math.min(w, short * first(25_000)); return shape(polygon(lean, 0, w, 0, w - lean, h, 0, h)); }
    case 'flowChartInputOutput': return shape(polygon(w / 5, 0, w, 0, w * 0.8, h, 0, h));
    case 'flowChartManualOperation': return shape(polygon(0, 0, w, 0, w * 0.8, h, w / 5, h));
    case 'flowChartManualInput': return shape(polygon(0, h / 5, w, 0, w, h, 0, h));
    case 'trapezoid': { const lean = Math.min(w / 2, short * first(25_000)); return shape(polygon(lean, 0, w - lean, 0, w, h, 0, h)); }
    case 'pentagon': return shape(polygon(w / 2, 0, w, h * 0.382, w * 0.809, h, w * 0.191, h, 0, h * 0.382));
    case 'hexagon': { const cut = Math.min(w / 2, short * first(25_000)); return shape(polygon(cut, 0, w - cut, 0, w, h / 2, w - cut, h, cut, h, 0, h / 2)); }
    case 'flowChartOffpageConnector': return shape(polygon(0, 0, w, 0, w, h * 0.8, w / 2, h, 0, h * 0.8));
    case 'homePlate': { const head = Math.min(w, short * first(50_000)); return shape(polygon(0, 0, w - head, 0, w, h / 2, w - head, h, 0, h)); }
    case 'chevron': { const head = Math.min(w, short * first(50_000)); return shape(polygon(0, 0, w - head, 0, w, h / 2, w - head, h, 0, h, head, h / 2)); }
    case 'rightArrow': return shape(arrow(w, h, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)));
    case 'leftArrow': return shape(mirror(arrow(w, h, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)), w));
    case 'downArrow': return shape(upright(arrow(h, w, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)), h, false));
    case 'upArrow': return shape(upright(arrow(h, w, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)), h, true));
    case 'leftRightArrow': return shape(both(w, h, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)));
    case 'upDownArrow': return shape(upright(both(h, w, Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)), h, false));
    case 'plus': { const x = Math.min(short / 2, short * (name === 'mathPlus' ? 0.38 : first(25_000))); return shape(polygon(x, 0, w - x, 0, w - x, x, w, x, w, h - x, w - x, h - x, w - x, h, x, h, x, h - x, 0, h - x, 0, x, x, x)); }
    case 'mathMinus': return shape(polygon(w * 0.13, h * 0.38, w * 0.87, h * 0.38, w * 0.87, h * 0.62, w * 0.13, h * 0.62));
    case 'corner': { const [foot, side] = [short * share('adj1', 50_000), short * share('adj2', 50_000)]; return shape(polygon(0, 0, side, 0, side, h - foot, w, h - foot, w, h, 0, h)); }
    case 'halfFrame': { const t = short / 3; return shape(polygon(0, 0, w, 0, w - t, t, t, t, t, h - t, 0, h)); }
    case 'frame': { const t = short * first(12_500); return shape(`${polygon(0, 0, w, 0, w, h, 0, h)}${polygon(t, t, t, h - t, w - t, h - t, w - t, t)}`); }
    case 'star4': return shape(star(4, w, h, Math.min(1, first(12_500) * 2)));
    case 'star5': return shape(star(5, w, h, Math.min(1, first(19_098) * 2)));
    case 'star6': return shape(star(6, w, h, Math.min(1, first(28_868) * 2)));
    case 'star8': case 'star10': case 'star12': case 'star16': case 'star24': return shape(star(Number(name.slice(4)), w, h, Math.min(1, first(37_500) * 2)));
    case 'heart': return shape(`M${n(w / 2)} ${n(h)}C${n(-w * 0.35)} ${n(h * 0.45)} ${n(w * 0.12)} ${n(-h * 0.3)} ${n(w / 2)} ${n(h * 0.25)}C${n(w * 0.88)} ${n(-h * 0.3)} ${n(w * 1.35)} ${n(h * 0.45)} ${n(w / 2)} ${n(h)}Z`);
    case 'teardrop': return shape(`M${n(w)} 0L${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 1 1 ${n(w / 2)} 0Z`);
    case 'can': { const r = Math.min(h / 4, short * first(25_000) / 2); return shape(`M0 ${n(r)}A${n(w / 2)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}L${n(w)} ${n(h - r)}A${n(w / 2)} ${n(r)} 0 0 1 0 ${n(h - r)}Z`); }
    case 'flowChartDocument': return shape(`M0 0L${n(w)} 0L${n(w)} ${n(h * 0.82)}C${n(w / 2)} ${n(h * 0.82)} ${n(w / 2)} ${n(h * 1.1)} 0 ${n(h * 0.93)}Z`);
    case 'flowChartDelay': return shape(`M0 0L${n(w / 2)} 0A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w / 2)} ${n(h)}L0 ${n(h)}Z`);
    case 'leftBracket': { const r = Math.min(w, short * first(8_333)); return open(`M${n(w)} 0A${n(w)} ${n(r)} 0 0 0 0 ${n(r)}L0 ${n(h - r)}A${n(w)} ${n(r)} 0 0 0 ${n(w)} ${n(h)}`); }
    case 'rightBracket': { const r = Math.min(w, short * first(8_333)); return open(`M0 0A${n(w)} ${n(r)} 0 0 1 ${n(w)} ${n(r)}L${n(w)} ${n(h - r)}A${n(w)} ${n(r)} 0 0 1 0 ${n(h)}`); }
    case 'leftBrace': return open(mirror(brace(w, h, short * share('adj1', 8_333), h * share('adj2', 50_000)), w));
    case 'rightBrace': return open(brace(w, h, short * share('adj1', 8_333), h * share('adj2', 50_000)));
    case 'wedgeRectCallout': return shape(bubble(w, h, 0, share('adj1', -20_833), share('adj2', 62_500)));
    case 'wedgeRoundRectCallout': return shape(bubble(w, h, short * Math.max(0, Math.min(0.5, share('adj3', 16_667))), share('adj1', -20_833), share('adj2', 62_500)));
    case 'wedgeEllipseCallout': {
      const [dx, dy] = [share('adj1', -20_833), share('adj2', 62_500)];
      const to = (Math.atan2(dy, dx) * 180) / Math.PI;
      return shape(Math.hypot(dx, dy) <= 0.5 ? oval(w / 2, h / 2, w / 2, h / 2) : `${arc(w, h, to + 12, 336, 'open')}L${n(w * (0.5 + dx))} ${n(h * (0.5 + dy))}Z`);
    }
    case 'cloud': case 'cloudCallout': return shape(cloud(w, h));
    default: return shape(polygon(0, 0, w, 0, w, h, 0, h));
  }
}

/** Where words may stand inside an outline: the room it keeps free at its left, top, right and bottom. */
export function wordsRoom(name: string, w: number, h: number, adj: ReadonlyMap<string, number> = new Map()): [number, number, number, number] {
  const short = Math.min(w, h);
  const share = (key: string, usual: number): number => Math.max(0, Math.min(1, (adj.get(key) ?? usual) / 100_000));
  const first = (usual: number): number => short * share(adj.has('adj') ? 'adj' : 'adj1', usual);
  const even = (across: number, along: number): [number, number, number, number] => [across, along, across, along];
  const [body, head] = [Math.min(1, share('adj1', 50_000)), short * share('adj2', 50_000)];
  const kind = SAME[name] ?? name;
  switch (kind) {
    case 'ellipse': case 'donut': case 'wedgeEllipseCallout': case 'teardrop': case 'chord': case 'pie': return even(w * 0.1464, h * 0.1464);
    case 'diamond': return even(w / 4, h / 4);
    case 'roundRect': case 'wedgeRoundRectCallout': { const r = kind === 'roundRect' ? first(16_667) : short * share('adj3', 16_667); return even(Math.min(short / 2, r) * 0.29, Math.min(short / 2, r) * 0.29); }
    case 'flowChartTerminator': return even(w * 0.047, h * 0.1464);
    case 'octagon': case 'plaque': return even(first(16_667) / 2, first(16_667) / 2);
    case 'triangle': { const at = Math.max(0, Math.min(1, (adj.get('adj') ?? 50_000) / 100_000)); return [(w * at) / 2, h / 2, (w * (1 - at)) / 2, 0]; }
    case 'rtTriangle': return [w / 12, (h * 7) / 12, (w * 5) / 12, h / 12];
    case 'flowChartMerge': return [w / 4, 0, w / 4, h / 2];
    case 'parallelogram': case 'trapezoid': case 'hexagon': return even(Math.min(w / 3, first(25_000) * 0.6), h * 0.1);
    case 'flowChartInputOutput': case 'flowChartManualOperation': return even(w / 5, 0);
    case 'pentagon': return [w * 0.19, h * 0.24, w * 0.19, 0];
    case 'homePlate': return [0, 0, Math.min(w, first(50_000)) / 2, 0];
    case 'chevron': return even(Math.min(w / 3, first(50_000)), 0);
    case 'rightArrow': return [0, (h * (1 - body)) / 2, Math.min(w, head) * body, (h * (1 - body)) / 2];
    case 'leftArrow': return [Math.min(w, head) * body, (h * (1 - body)) / 2, 0, (h * (1 - body)) / 2];
    case 'downArrow': return [(w * (1 - body)) / 2, 0, (w * (1 - body)) / 2, Math.min(h, head) * body];
    case 'upArrow': return [(w * (1 - body)) / 2, Math.min(h, head) * body, (w * (1 - body)) / 2, 0];
    case 'leftRightArrow': return even(Math.min(w / 2, head) * body, (h * (1 - body)) / 2);
    case 'upDownArrow': return even((w * (1 - body)) / 2, Math.min(h / 2, head) * body);
    case 'frame': return even(first(12_500), first(12_500));
    case 'can': return [0, first(25_000), 0, 0];
    case 'foldedCorner': return [0, 0, 0, first(16_667)];
    case 'flowChartDocument': return [0, 0, 0, h * 0.2];
    case 'heart': return [w * 0.17, h * 0.25, w * 0.17, h * 0.33];
    case 'star5': return [w * 0.31, h * 0.38, w * 0.31, h * 0.24];
    case 'star4': case 'star6': case 'star8': case 'star10': case 'star12': case 'star16': case 'star24': return even(w * 0.2, h * 0.2);
    case 'cloud': case 'cloudCallout': return [w * 0.138, h * 0.151, w * 0.209, h * 0.197];
    default: return [0, 0, 0, 0];
  }
}

/** The path as seen in a mirror standing at half of `w`; arcs turn the other way round. */
function mirror(path: string, w: number): string {
  return path.replace(/([MLA])([^MLACZ]*)/g, (_all, kind: string, rest: string) => {
    const at = rest.trim().split(' ').map(Number);
    if (kind === 'A') return `A${n(at[0]!)} ${n(at[1]!)} 0 ${at[3]} ${at[4] ? 0 : 1} ${n(w - at[5]!)} ${n(at[6]!)}`;
    return `${kind}${n(w - at[0]!)} ${n(at[1]!)}`;
  });
}

function brace(w: number, h: number, bend: number, tip: number): string {
  const r = Math.max(0.1, Math.min(bend, tip / 2, (h - tip) / 2));
  const x = w / 2;
  return `M0 0A${n(x)} ${n(r)} 0 0 1 ${n(x)} ${n(r)}L${n(x)} ${n(tip - r)}A${n(x)} ${n(r)} 0 0 0 ${n(w)} ${n(tip)}A${n(x)} ${n(r)} 0 0 0 ${n(x)} ${n(tip + r)}L${n(x)} ${n(h - r)}A${n(x)} ${n(r)} 0 0 1 0 ${n(h)}`;
}

/** A speech bubble: a rectangle with corners of `r`, its tip going out of the side it points across, as Office places it. */
function bubble(w: number, h: number, r: number, dx: number, dy: number): string {
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return corners(w, h, r, r, r, r);
  const tip = `L${n(w * (0.5 + dx))} ${n(h * (0.5 + dy))}`;
  const upDown = Math.abs(dy) > Math.abs(dx);
  const [a, b] = (upDown ? dx : dy) > 0 ? [7 / 12, 10 / 12] : [2 / 12, 5 / 12];
  const turn = (x: number, y: number): string => (r ? `A${n(r)} ${n(r)} 0 0 1 ${n(x)} ${n(y)}` : '');
  const top = upDown && dy < 0 ? `L${n(w * a)} 0${tip}L${n(w * b)} 0` : '';
  const right = !upDown && dx > 0 ? `L${n(w)} ${n(h * a)}${tip}L${n(w)} ${n(h * b)}` : '';
  const foot = upDown && dy > 0 ? `L${n(w * b)} ${n(h)}${tip}L${n(w * a)} ${n(h)}` : '';
  const left = !upDown && dx < 0 ? `L0 ${n(h * b)}${tip}L0 ${n(h * a)}` : '';
  return `M${n(r)} 0${top}L${n(w - r)} 0${turn(w, r)}${right}L${n(w)} ${n(h - r)}${turn(w - r, h)}${foot}L${n(r)} ${n(h)}${turn(0, h - r)}${left}L0 ${n(r)}${turn(r, 0)}Z`;
}

/** Nine puffs around an ellipse. */
function cloud(w: number, h: number): string {
  const at = (i: number): [number, number] => {
    const turn = (i * 2 * Math.PI) / 9;
    return [w / 2 + w * 0.41 * Math.cos(turn), h / 2 + h * 0.37 * Math.sin(turn)];
  };
  let out = `M${at(0).map(n).join(' ')}`;
  for (let i = 1; i <= 9; i++) {
    const [from, to] = [at(i - 1), at(i)];
    const r = Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.55;
    out += `A${n(r)} ${n(r)} 0 0 1 ${to.map(n).join(' ')}`;
  }
  return `${out}Z`;
}