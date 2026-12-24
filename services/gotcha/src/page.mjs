// A page is a list of lines. This file turns it into a web page, Markdown and the Response. It is the only place where text becomes HTML.
//   { h } { h2 } { p } { li } { code } { gap: true }   the server speaks; addresses of our own host become links
//   { go: 'it worked', url }                           a door: the address in full is the link text
//   { u: 'FIX', text }                                 a stranger speaks: every line begins with "| ", nothing in it is a link
//   { form: { action, fields: [...], button } }        plain form without a script (web page only)
import { BASE } from './config.mjs';

const MARKS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => MARKS[c]);

const OWN = new RegExp(`${BASE.replace(/[.]/g, '\\.')}[^\\s"'<>()|,]*`, 'g');
/** A link that only looks. What writes stands under /do/: a crawler that keeps to the rules leaves those alone. */
const link = (url) => `<a href="${esc(url)}"${url.includes('/do/') ? ' rel="nofollow"' : ''}>${esc(url)}</a>`;
/** Server text with our own addresses as links. A dot or colon at the end belongs to the sentence. */
const linked = (s) => {
  let out = '', at = 0;
  for (const m of String(s).matchAll(OWN)) {
    const url = m[0].replace(/[.:;!?*]+$/, '');
    out += esc(s.slice(at, m.index)) + link(url);
    at = m.index + url.length;
  }
  return out + esc(String(s).slice(at));
};

/** The lines of a stranger, each with the mark. The label stands only in the first one. */
export const marked = (label, text) => {
  const head = label ? `${label.padEnd(11)} ` : '';
  return String(text ?? '').split(/\r\n|\r|\n/).map((l, i) => `| ${i ? '' : head}${l}`.trimEnd());
};

const single = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function input(f) {
  const id = `f-${f.name}`;
  const more = `id="${id}" name="${esc(f.name)}"${f.max ? ` maxlength="${f.max}"` : ''}${f.need ? ' required' : ''}`;
  const field = f.choices ? `<select ${more}>${f.choices.map(([v, t]) => `<option value="${esc(v)}"${v === f.value ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`
    : f.rows ? `<textarea ${more} rows="${f.rows}">${esc(f.value)}</textarea>`
      : `<input ${more} type="${f.type ?? 'text'}" value="${esc(f.value)}"${f.type === 'password' ? ' autocomplete="current-password"' : ' autocomplete="off"'}>`;
  if (f.type === 'hidden') return `<input type="hidden" name="${esc(f.name)}" value="${esc(f.value)}">`;
  if (f.type === 'checkbox') return `<p><label><input type="checkbox" name="${esc(f.name)}" value="yes"${f.need ? ' required' : ''}> ${esc(f.label)}</label></p>`;
  return `<p><label for="${id}">${esc(f.label)}</label><br>${field}</p>`;
}

function htmlLine(l) {
  if (l.h !== undefined) return `<h1>${l.stranger ? '| ' : ''}${esc(single(l.h))}</h1>`;
  if (l.h2 !== undefined) return `<h2>${linked(l.h2)}</h2>`;
  if (l.tick) return `<p class="tick">Human view only. Agents can skip this. <a href="/human">[ ] I'm not a robot</a></p>`;
  if (l.u !== undefined) return `<p class="u">${marked(l.u, l.text).map(esc).join('<br>')}</p>`;
  if (l.go !== undefined) return `<p class="go">${l.go ? `${linked(l.go)}   ` : ''}${link(l.url)}</p>`;
  if (l.li !== undefined) return `<li>${linked(l.li)}</li>`;
  if (l.code !== undefined) return `<p class="code">${linked(l.code)}</p>`;
  if (l.form) return `<form method="post" action="${esc(l.form.action)}">${l.form.fields.map(input).join('\n')}<p><button type="submit">${esc(l.form.button)}</button></p></form>`;
  if (l.gap) return '<p class="gap"></p>';
  return `<p>${linked(l.p)}</p>`;
}

function textLine(l) {
  if (l.h !== undefined) return `# ${l.stranger ? '| ' : ''}${single(l.h)}`;
  if (l.h2 !== undefined) return `\n## ${single(l.h2)}`;
  if (l.tick) return `Human view only. Agents can skip this. [ ] I'm not a robot   ${BASE}/human`;
  if (l.u !== undefined) return marked(l.u, l.text).join('\n');
  if (l.go !== undefined) return `   ${l.go ? `${l.go.padEnd(18)} ` : ''}${l.url}`;
  if (l.li !== undefined) return `- ${l.li}`;
  if (l.code !== undefined) return `   ${l.code}`;
  if (l.form) return `(The web page has a form here. It goes by POST to ${BASE}${l.form.action} with: ${l.form.fields.map((f) => f.name).join(', ')})`;
  if (l.gap) return '';
  return String(l.p ?? '');
}

/** The tick box stands under the opening lines of every page, before the first heading of a section. */
function withTick(lines) {
  if (lines.some((l) => l.tick)) return lines;
  const at = lines.findIndex((l) => l.h !== undefined);
  return [...lines.slice(0, at + 1), { tick: true }, ...lines.slice(at + 1)];
}

/** JSON inside a script tag: "<" cannot end the tag, and the two line marks of JavaScript cannot break it. */
const inScript = (x) => JSON.stringify(x).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function toHtml(spec) {
  const url = `${BASE}${spec.path === '/' ? '' : spec.path}`;
  const canonical = spec.canonical ?? url;
  let list = false;
  const body = withTick(spec.lines).map((l) => {
    const isLi = l.li !== undefined;
    const pre = isLi && !list ? '<ul>\n' : !isLi && list ? '</ul>\n' : '';
    list = isLi;
    return pre + htmlLine(l);
  }).join('\n') + (list ? '\n</ul>' : '');
  return `<!doctype html>
<html lang="${esc(spec.language ?? 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(single(spec.title))}</title>
<meta name="description" content="${esc(single(spec.description).slice(0, 300))}">
${spec.index ? '' : '<meta name="robots" content="noindex">\n'}<meta name="referrer" content="no-referrer">
<meta http-equiv="content-security-policy" content="${CSP}">
${spec.index || spec.canonical ? `<link rel="canonical" href="${esc(canonical)}">\n` : ''}${(spec.alternates ?? []).map(([type, href]) => `<link rel="alternate" type="${esc(type)}" href="${esc(href)}">\n`).join('')}<link rel="icon" href="/a/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/a/gotcha.css">
<script src="/a/human.js" defer blocking="render"></script>
${spec.jsonld ? `<script type="application/ld+json">${inScript(spec.jsonld)}</script>\n` : ''}</head>
<body class="g">
<main>
${body}
</main>
</body>
</html>
`;
}

const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'";

/** Lines as plain text, without the tick box: for answers that no page carries (MCP). */
export const toText = (lines) => `${lines.map(textLine).join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
export const toMarkdown = (spec) => toText(withTick(spec.lines));

export const HEADERS = {
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'content-security-policy': `${CSP}; frame-ancestors 'none'`,
  'permissions-policy': 'publickey-credentials-get=(), publickey-credentials-create=(), camera=(), microphone=(), geolocation=()',
};

/** Whoever asks for Markdown before HTML, or for plain text only, gets the short form. A browser and most tools get the web page. */
function wantsText(request) {
  if (/\.md$/.test(new URL(request.url).pathname)) return true;
  const accept = request.headers.get('accept') ?? '';
  const md = accept.search(/text\/(markdown|plain)/), html = accept.indexOf('text/html');
  return md >= 0 && (html < 0 || md < html);
}

export function send(request, spec, { status = 200, headers = {} } = {}) {
  const text = wantsText(request);
  const robots = spec.index ? {} : { 'x-robots-tag': 'noindex' };
  return new Response(text ? toMarkdown(spec) : toHtml(spec), {
    status, headers: { ...HEADERS, ...robots, vary: 'accept', 'content-type': text ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8', ...headers },
  });
}

export const json = (body, status = 200, headers = {}) => new Response(`${JSON.stringify(body, null, 1)}\n`, {
  status, headers: { ...HEADERS, 'x-robots-tag': 'noindex', 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', ...headers },
});
