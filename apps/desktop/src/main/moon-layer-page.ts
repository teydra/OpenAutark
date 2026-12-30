// The page of Moonwalk's drawing layer: texts, circles and arrows over one display, each with a small ✕.
// Owns: how a mark looks and where its words fit on the screen. Never: decides what stands there. Only talks to moon-layer.ts.
// The words can come from a model that read a page: they only ever become text, never markup.

export function layerPage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src wf-file://marks">
<title></title>
<style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;user-select:none;cursor:default}
svg.sheet{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible}
.line{fill:none;stroke-linecap:round;stroke-linejoin:round}
.edge{stroke:#fff;stroke-opacity:.9;stroke-width:8}.ink{stroke-width:4}
.shape{filter:drop-shadow(0 2px 6px rgb(0 0 0/.35))}
.draw{stroke-dasharray:1;stroke-dashoffset:1;animation:draw .5s ease-out forwards}
.words{position:fixed;box-sizing:border-box;max-width:min(440px,calc(100vw - 32px));max-height:60vh;overflow:hidden;padding:11px 40px 11px 15px;border-radius:14px;
 font:500 15px/1.45 system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;box-shadow:0 6px 24px rgb(0 0 0/.32),0 0 0 1px rgb(255 255 255/.14);animation:rise .18s ease-out}
.label{font-size:14px;padding:7px 34px 7px 12px;border-radius:11px;max-width:min(320px,calc(100vw - 32px))}
.x{position:fixed;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;cursor:pointer;background:transparent;color:inherit;opacity:.72}
.x svg{width:11px;height:11px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
.x:hover{opacity:1;background:rgb(127 127 127/.32)}
.x.alone{background:#202126;color:#fff;opacity:1;box-shadow:0 2px 8px rgb(0 0 0/.35)}.x.alone:hover{background:#3a3d49}
@keyframes draw{to{stroke-dashoffset:0}}@keyframes rise{from{opacity:0;transform:translateY(-6px)}}
@media(prefers-reduced-motion:reduce){.draw{animation:none;stroke-dashoffset:0}.words{animation:none}}
</style></head><body><svg class="sheet" id="sheet"></svg>
<script>
const SVG = 'http://www.w3.org/2000/svg', INK = '#6f7cff', PAPER = '#202126', EDGE = 12;
const sheet = document.getElementById('sheet');
const shown = new Map(); // id → { key, parts }
let over = false;
const say = body => fetch(location.href, { method: 'POST', body: JSON.stringify(body) }).catch(() => {});
const mouse = now => { if (now !== over) { over = now; say({ over: now }); } };
document.addEventListener('mousemove', e => mouse(!!(e.target instanceof Element && e.target.closest('.x'))));
document.addEventListener('mouseleave', () => mouse(false));
const clamp = (n, low, high) => Math.max(low, Math.min(n, Math.max(low, high)));

// Dark words on a light ground and the other way round, unless the order names both colours.
function reads(on) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(on.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#16181d' : '#ffffff';
}
function svg(name, attributes, parent) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}
function line(paths, color) {
  const shape = svg('g', { class: 'shape' }, sheet);
  for (const cls of ['edge', 'ink']) for (const d of paths) {
    const path = svg('path', { d, class: 'line draw ' + cls, pathLength: 1 }, shape);
    if (cls === 'ink') path.style.stroke = color;
  }
  return shape;
}
function cross(id, x, y, look) {
  const button = document.createElement('div');
  button.className = 'x' + (look ? '' : ' alone');
  button.setAttribute('role', 'button');
  button.setAttribute('aria-label', 'Close');
  svg('path', { d: 'M1 1l9 9M10 1l-9 9' }, svg('svg', { viewBox: '0 0 11 11' }, button));
  if (look) button.style.color = look;
  button.style.left = clamp(x, 0, innerWidth - 24) + 'px';
  button.style.top = clamp(y, 0, innerHeight - 24) + 'px';
  button.onclick = () => { mouse(false); say({ close: id }); };
  document.body.append(button);
  return button;
}
// The words with their ✕. place(width, height) gives the wished top left; it always ends up whole on the screen.
function words(mark, label, place) {
  const box = document.createElement('div');
  const ground = mark.background || PAPER;
  box.className = 'words' + (label ? ' label' : '');
  box.textContent = mark.text;
  box.style.background = ground;
  box.style.color = (!label && mark.color) || reads(ground);
  document.body.append(box);
  const { offsetWidth: w, offsetHeight: h } = box, at = place(w, h);
  const x = clamp(at.x, EDGE, innerWidth - w - EDGE), y = clamp(at.y, EDGE, innerHeight - h - EDGE);
  box.style.left = x + 'px'; box.style.top = y + 'px';
  return [box, cross(mark.id, x + w - (label ? 28 : 32), y + (label ? 5 : 8), box.style.color)];
}
function circle(mark) {
  const pad = 9, x = mark.box.x - pad, y = mark.box.y - pad, w = mark.box.width + 2 * pad, h = mark.box.height + 2 * pad;
  const r = Math.min(w, h) / 2; // a circle round something small, a pill round a wide button
  const d = 'M' + (x + r) + ' ' + y + 'H' + (x + w - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w) + ' ' + (y + r) + 'V' + (y + h - r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + w - r) + ' ' + (y + h)
    + 'H' + (x + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + x + ' ' + (y + h - r) + 'V' + (y + r) + 'A' + r + ' ' + r + ' 0 0 1 ' + (x + r) + ' ' + y + 'Z';
  const parts = [line([d], mark.color || INK)];
  if (!mark.text) return [...parts, cross(mark.id, x + w - 8, y - 16)];
  return [...parts, ...words(mark, true, (tw, th) => ({ x: x + w / 2 - tw / 2, y: y + h + 12 + th + EDGE > innerHeight ? y - th - 12 : y + h + 12 }))];
}
function arrow(mark) {
  const to = mark.to;
  // Without a start it comes from the middle of the screen, where there is room for it.
  const cx = innerWidth / 2 - to.x, cy = innerHeight / 2 - to.y, far = Math.hypot(cx, cy);
  const from = mark.from || (far < 40 ? { x: to.x - 90, y: to.y + 90 } : { x: to.x + cx / far * 130, y: to.y + cy / far * 130 });
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(40, len * .18), mx = (from.x + to.x) / 2 - dy / len * bend, my = (from.y + to.y) / 2 + dx / len * bend;
  const a = Math.atan2(to.y - my, to.x - mx), tip = { x: to.x - Math.cos(a) * 6, y: to.y - Math.sin(a) * 6 };
  const wing = t => (tip.x - Math.cos(a + t) * 18) + ' ' + (tip.y - Math.sin(a + t) * 18);
  const parts = [line(['M' + from.x + ' ' + from.y + 'Q' + mx + ' ' + my + ' ' + tip.x + ' ' + tip.y, 'M' + wing(.5) + 'L' + tip.x + ' ' + tip.y + 'L' + wing(-.5)], mark.color || INK)];
  if (!mark.text) return [...parts, cross(mark.id, from.x - 12 - dx / len * 18, from.y - 12 - dy / len * 18)];
  // The words stand behind the arrow's start, on the side it comes from.
  return [...parts, ...words(mark, true, (w, h) => Math.abs(dx) > Math.abs(dy)
    ? { x: dx > 0 ? from.x - w - 10 : from.x + 10, y: from.y - h / 2 } : { x: from.x - w / 2, y: dy > 0 ? from.y - h - 10 : from.y + 10 })];
}
let stack = 0;
function text(mark) {
  if (mark.at) return words(mark, false, () => mark.at);
  const parts = words(mark, false, w => ({ x: mark.top.x - w / 2, y: mark.top.y + stack }));
  return parts;
}
window.paint = marks => {
  const here = new Set(marks.map(mark => mark.id));
  for (const [id, { parts }] of shown) if (!here.has(id)) { for (const part of parts) part.remove(); shown.delete(id); }
  stack = 0; // texts without a place stand below each other
  for (const mark of marks) {
    const free = mark.kind === 'text' && !mark.at, key = JSON.stringify(mark) + (free ? stack : '');
    const old = shown.get(mark.id);
    if (old?.key !== key) {
      for (const part of old?.parts || []) part.remove();
      shown.set(mark.id, { key, parts: mark.kind === 'text' ? text(mark) : mark.kind === 'circle' ? circle(mark) : arrow(mark) });
    }
    if (free) stack += shown.get(mark.id).parts[0].offsetHeight + 8;
  }
  if (!document.querySelector('.x:hover')) mouse(false);
};
</script></body></html>`;
}
