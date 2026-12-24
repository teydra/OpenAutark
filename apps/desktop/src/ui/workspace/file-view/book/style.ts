// A book can keep its emphasis and alignment, not its colours, layout constraints, downloads or font sizes.
// Owns: a short list of reading styles for the sandbox. Never: passes through a rule, selector or URL unchecked.

import { attr } from '../../../../shared/files/xml-scan.ts';

export const readingStyle = `
  :root { color-scheme: light dark; background: Canvas; color: CanvasText; }
  body { margin: auto; padding: 1em; max-width: 39em; font: 18px/1.6 Georgia, serif; overflow-wrap: anywhere; }
  h1,h2,h3,h4 { line-height: 1.25; } h1 { font-size: 1.65em; }
  img { max-width: 100%; height: auto; } img.cover { display: block; margin: auto; max-height: 88vh; object-fit: contain; }
  figure,blockquote { margin: 1em; } pre { white-space: pre-wrap; }
  table { display: block; overflow: auto; border-collapse: collapse; } td,th { padding: .3em; border: 1px solid; }
  .omitted { font: 14px/1.5 system-ui; }
`;

function declarations(source: string): string {
  const safe: string[] = [];
  for (const pair of source.slice(0, 2048).toLowerCase().split(';')) {
    const rule = pair.trim().replace(/\s+/g, ' ');
    if (/^(text-align: ?(left|right|center|justify|start|end)|font-style: ?(italic|normal)|font-weight: ?(bold|normal|[4-9]00)|text-decoration: ?(underline|line-through)|font-variant: ?small-caps|text-indent: ?[0-3](\.\d)?em)$/.test(rule)) safe.push(rule);
  }
  return safe.join(';');
}

const classes = /^[a-zA-Z_][\w-]{0,47}$/;
export function attributes(attrs: string): string {
  const names = attr(attrs, 'class')?.split(/\s+/).filter((value) => classes.test(value)).slice(0, 8).join(' ');
  const style = declarations(attr(attrs, 'style') ?? '');
  const dir = attr(attrs, 'dir');
  return (names ? ` class="${names}"` : '') + (style ? ` style="${style}"` : '') +
    (dir === 'rtl' || dir === 'ltr' ? ` dir="${dir}"` : '');
}

/** Simple selectors only: no at-rules, comments, escapes, combinators or pseudo classes. */
export function stylesheet(css: string): string {
  let out = '';
  for (const block of css.slice(0, 64 * 1024).split('}')) {
    const open = block.indexOf('{');
    if (open < 1 || open > 256) continue;
    const selectors = block.slice(0, open).split(',').map((s) => s.trim())
      .filter((s) => /^(?:[a-z][a-z0-9]{0,14})?(?:\.[\w-]{1,48})?$/.test(s) && s);
    const rules = declarations(block.slice(open + 1));
    if (selectors.length && rules) out += selectors.join(',') + '{' + rules + '}';
    if (out.length > 16 * 1024) break;
  }
  return out;
}
