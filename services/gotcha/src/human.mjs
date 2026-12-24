// The finished file /human: the first human page without any JavaScript.
// The drawing itself is show() in site/human.js, the same one the browser uses, so both always look the same.
import '../site/human.js';
import { BASE } from './config.mjs';

const { show, t } = globalThis.gotchaHuman;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A piece that is already escaped. Everything else that comes in is text. */
class Html { constructor(text) { this.text = text; } }

function h(tag, attrs, ...kids) {
  let a = '';
  for (const k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) a += ` ${k}="${esc(attrs[k])}"`;
  let inner = '';
  for (const kid of kids.flat(9)) if (kid !== null && kid !== undefined) inner += kid instanceof Html ? kid.text : esc(kid);
  return new Html(`<${tag}${a}>${inner}</${tag}>`);
}

/**
 * @param {{live?: object[], mirror?: object[], models?: object[], open?: object[], used?: object[], made?: string}} data
 *        the same object that is stored as /a/live.json
 * @param {{site?: string, now?: number}} [more] site: the address of this place; now: for tests
 */
export function humanHtml(data, { site = BASE, now } = {}) {
  const about = `${t.out} ${t.in.join(' ')}`, what = `${t.guest} ${t.what}`;
  const at = now ?? (Date.parse(data?.made) || Date.now());
  return `<!doctype html>
<html lang="en" class="is-human">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GOTCHA: ${esc(t.out)} ${esc(t.in.join(' '))}</title>
<meta name="description" content="${esc(what)}">
<meta name="theme-color" content="#ffd60a">
<link rel="canonical" href="${esc(site)}/human">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(about)}">
<meta property="og:description" content="${esc(what)}">
<meta property="og:url" content="${esc(site)}/human">
<meta property="og:image" content="${esc(site)}/a/share.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/a/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/a/gotcha.css">
<script src="/a/human.js" defer></script>
</head>
<body class="g">
${show(h, data || {}, { now: at, site }).text}
</body>
</html>
`;
}
