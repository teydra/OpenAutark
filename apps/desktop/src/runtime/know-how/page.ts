// 2.1.113 (22.12.2026): a web page as text to work by. An agent that opens a found page wants what its author wrote, not the
// menu, the cookie line and two hundred link addresses: the main part of the page with its headings, and – for the list
// of hits – what the page says about itself (title, meta description) and the headings it is made of.
// Owns: cutting a page's HTML down to its main text and reading its own description. Pure.
// Never: fetches, or judges whether a page is good (search.ts).

import { htmlToText } from '../tools/builtin/web.ts';
import { decodeEntities, stripTags } from '../tools/builtin/web-search.ts';

/** What a page says about itself. */
export interface PageFacts { title: string; description: string; heads: string[]; sells?: true }

/** Parts of a page that are never its text. */
const CHROME = /<(script|style|noscript|svg|template|iframe|nav|footer|aside|form|button|select|head)\b[\s\S]*?<\/\1>/gi;
/** An article or main element with less than this part of the text around it is a teaser beside the real text. */
const MAIN_SHARE = 0.4;

const plain = (html: string): string => decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();

function attr(tag: string, name: string): string {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? m[1] ?? m[2] ?? '' : '';
}

/** The inner HTML of the longest element of this name, by balanced tags. */
function longest(html: string, name: string): string {
  let best = '';
  let depth = 0;
  let from = 0;
  for (const tag of html.matchAll(new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi'))) {
    if (!tag[1]) {
      if (depth++ === 0) from = tag.index + tag[0].length;
    } else if (depth && --depth === 0 && tag.index - from > best.length) best = html.slice(from, tag.index);
  }
  return best;
}

/** A part of an address where a site takes money for what it offers. Not "sign up" or "get started": forums and manuals have those too. */
const PRICES = /\/(?:pricing|prices?|preise|tarife?s?|precios|prezzi|checkout|contact-sales|book-a-demo|request-a?-?demo|free-trial)(?:[/?#.]|$)/i;

/** Whether a page links to prices on its own site: its host, or one above or below it (blog.x.com and x.com). Menus and footers count, that is where the link stands. */
function sellsHere(html: string, url: string): boolean {
  const host = (address: string): string => new URL(address).hostname.replace(/^www\./, '');
  const own = host(url);
  return [...html.matchAll(/<a\b[^>]*>/gi)].some(([tag]) => {
    const href = decodeEntities(attr(tag, 'href'));
    if (!PRICES.test(href) || !URL.canParse(href, url)) return false;
    const to = new URL(href, url), there = host(to.href);
    return PRICES.test(to.pathname) && (there === own || there.endsWith(`.${own}`) || own.endsWith(`.${there}`));
  });
}

/** The page without chrome; within it its main element, within that its longest article – each where it holds the text. */
function mainHtml(html: string): string {
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(CHROME, ' ');
  const main = ['main', 'article'].reduce((around, name) => {
    const part = longest(around, name);
    return plain(part).length >= plain(around).length * MAIN_SHARE ? part : around;
  }, body);
  // A header holds the menu – or the page's own heading, which stays.
  return main.replace(/<header\b[\s\S]*?<\/header>/gi, (header) => (/<h1\b/i.test(header) ? header : ' '));
}

/** The page's main text: headings as Markdown, lists as lists, a link as its words, no menus and no images. */
export function mainText(html: string): string {
  const words = mainHtml(html).replace(/<\/?a\b[^>]*>/gi, '').replace(/<img\b[^>]*>/gi, ' ');
  return htmlToText(words).split('\n').filter((line) => line.trim() !== '-' && !/^#{1,6}\s*$/.test(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Title, meta description and the headings (h2, h3) of the main part, each heading once, in page order; with its address also whether its site sells something. */
export function pageFacts(html: string, url?: string): PageFacts {
  const described = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = (attr(tag, 'name') || attr(tag, 'property')).toLowerCase();
    const said = plain(attr(tag, 'content'));
    if (said && !described.has(name)) described.set(name, said);
  }
  const heads = [...mainHtml(html).matchAll(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => plain(m[2])).filter((head) => head.length > 2);
  return {
    title: plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') || described.get('og:title') || '',
    description: described.get('description') ?? described.get('og:description') ?? '',
    heads: [...new Set(heads)],
    ...(url && sellsHere(html, url) ? { sells: true as const } : {}),
  };
}
