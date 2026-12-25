// A plugin's page as one document: its HTML with every style sheet, script, picture and font it names from its own folder
// built in, so the desktop, the phone and a browser show the same text and none of them has to ask for a second file.
// Written by hand or put out by a bundler, both work: an address starting with `/` counts from the page's folder. A script
// file that waits for the page (defer, async) moves to the end of the body, because a script that stands in the page
// itself never waits. What cannot be built in stays as it is written and becomes a note; the rest still shows.
// The author's own Content-Security-Policy tag is dropped: 'self' means nothing in a document without an address, so it
// would only switch off what was built in. The policy the document runs under is the app's (service.ts).
// Building has a time limit, and nothing a page holds is an error here: that it could not be built is a note as well.
// Owns: which tags name a file and what stands in their place. Never: the wf helper, the policy, or reading the disk
// (files.ts).

import { decodeText, folderOf, targetOf, type PluginFiles } from './files.ts';
import { decodeEntities, encodeAttribute, tagsOf, type Tag } from './html.ts';
import { builtIn, buildCss, buildScript, insideScript, Notes, short, textOf, type PageParts } from './parts.ts';
import { withLimit } from './time-limit.ts';

/** How long one page may take. Pages of 8 MB took 0.3 to 2 s on a busy PC. */
const BUILD_MS = 5000;

export interface PluginDocument {
  html: string;
  /** The page's <title>. */
  title?: string;
  /** What could not be built in, one sentence each, for whoever builds the plugin. */
  notes: string[];
  /** It was stopped at the time limit: each further try costs that time again. */
  late?: true;
}

/** Script types that are a script (any other type is data the page reads itself). */
const SCRIPT_TYPE = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:babel|jsx))$/;
/** Files a browser cannot run before they are built. */
const SOURCE_FILE = /\.(?:tsx?|jsx|vue|svelte)$/i;
/** Attributes that name a file, by tag. */
const FILE_ATTRIBUTES = new Map<string, readonly string[]>(Object.entries({
  img: ['src'], source: ['src'], video: ['src', 'poster'], audio: ['src'], track: ['src'], input: ['src'],
  image: ['href', 'xlink:href'], body: ['background'], table: ['background'], td: ['background'],
}));

/**
 * Builds the page `page` (its path in the folder). Undefined: there is no such file, or it cannot be read. An empty `html`:
 * it could not be built, and the note says why.
 */
export function buildDocument(files: PluginFiles, page: string, options: { internet: boolean; limitMs?: number }): PluginDocument | undefined {
  const read = files.bytes(page);
  if ('why' in read || !files.take(read.bytes.length)) return undefined;
  let late = false;
  let note = `${page} takes too long to put together, so it cannot be shown. Make its files smaller or simpler.`;
  try {
    const built = withLimit(options.limitMs ?? BUILD_MS, () => (
      new Page({ files, notes: new Notes(options.internet), root: folderOf(page) }, page).build(decodeText(read.bytes).replace(/^\ufeff/, ''))
    ));
    if (built !== 'late') return built.value;
    late = true;
  } catch (error) {
    const why = error instanceof RangeError ? 'its files lead into one another too deep, or grow too large' : short(error instanceof Error ? error.message : String(error));
    note = `${page} cannot be put together: ${why}.`;
  }
  return { html: '', notes: [note], ...(late ? { late } : {}) };
}

class Page {
  private readonly parts: PageParts;
  private readonly page: string;
  /** Scripts that wait until the page is read, in their order. */
  private readonly waiting: string[] = [];

  constructor(parts: PageParts, page: string) {
    this.parts = parts;
    this.page = page;
  }

  build(html: string): PluginDocument {
    const out: string[] = [];
    let last = 0;
    let title: string | undefined;
    let drawing = 0;
    let bodyEnd: number | undefined; // where in `out` the waiting scripts go
    let pageEnd: number | undefined;
    for (const tag of tagsOf(html)) {
      if (tag.name === 'svg') drawing += tag.closing ? -1 : 1;
      if (tag.closing) {
        if (tag.name !== 'body' && tag.name !== 'html') continue;
        out.push(html.slice(last, tag.start));
        last = tag.start;
        if (tag.name === 'body') bodyEnd = out.length; else pageEnd = out.length;
        continue;
      }
      if (tag.name === 'title' && title === undefined && drawing <= 0) title = decodeEntities(tag.raw?.text ?? '').replace(/\s+/g, ' ').trim() || undefined;
      const instead = this.replace(tag, html);
      if (instead === undefined) continue;
      out.push(html.slice(last, tag.start), instead);
      last = tag.raw?.end ?? tag.end;
    }
    out.push(html.slice(last));
    if (this.waiting.length) out.splice(bodyEnd ?? pageEnd ?? out.length, 0, this.waiting.join(''));
    return { html: out.join(''), ...(title !== undefined ? { title } : {}), notes: this.parts.notes.list };
  }

  /** What stands in the tag's place (with its raw text and closing tag); undefined: it stays as it is. */
  private replace(tag: Tag, html: string): string | undefined {
    switch (tag.name) {
      case 'script': return this.script(tag, html);
      case 'link': return this.link(tag, html);
      case 'style': {
        const css = tag.raw?.text ?? '';
        const built = buildCss(this.parts, css, this.page);
        return built === css ? undefined : `${html.slice(tag.start, tag.end)}${built}</style>`;
      }
      case 'meta': return /^content-security-policy$/i.test(value(tag, 'http-equiv')?.trim() ?? '') ? '' : undefined;
      case 'base': return targetOf(value(tag, 'href') ?? '', '', '').kind === 'web' ? undefined : '';
      case 'a': case 'area': this.otherPage(tag); break;
      case 'iframe': case 'frame': case 'embed': case 'object': this.frame(tag); break;
      case 'use': this.drawing(tag); break;
    }
    return this.attributes(tag, html);
  }

  private script(tag: Tag, html: string): string | undefined {
    const type = (value(tag, 'type') ?? '').split(';')[0].trim().toLowerCase();
    if (tag.attributes.some((item) => item.name === 'nomodule')) return ''; // for browsers older than any that shows this
    const module = type === 'module';
    if (!SCRIPT_TYPE.test(type)) return undefined;
    const src = value(tag, 'src');
    if (src === undefined) {
      const code = tag.raw?.text ?? '';
      const built = buildScript(this.parts, code, this.page, module);
      return built === code ? undefined : `${html.slice(tag.start, tag.end)}${built}</script>`;
    }
    const target = targetOf(src, this.parts.root, this.parts.root);
    if (target.kind === 'keep') return undefined;
    if (target.kind === 'web') {
      this.parts.notes.fromWeb(this.page, target.url);
      return target.url === src ? undefined : this.rewrite(tag, html, new Map([['src', target.url]])) + (tag.raw?.text ?? '') + '</script>';
    }
    if (target.kind === 'outside') { this.parts.notes.left(this.page, src, 'outside'); return undefined; }
    if (SOURCE_FILE.test(target.name) && !/babel|jsx/.test(type)) {
      this.parts.notes.add(`${this.page} uses "${short(src)}", which has to be built first. Build the project and name the finished page in plugin.json, for example "dashboard": "dist/index.html".`);
      return undefined;
    }
    const code = textOf(this.parts, target.name, src, this.page);
    if (code === undefined) return undefined;
    const names = new Set(['src', 'defer', 'async', 'crossorigin', 'integrity', 'charset', 'referrerpolicy']);
    const kept = tag.attributes.filter((item) => !names.has(item.name)).map((item) => ` ${html.slice(item.start, item.end)}`).join('');
    const built = `<script${kept}>${insideScript(buildScript(this.parts, code, target.name, module), target.name)}</script>`;
    // A module waits by itself, also when it stands in the page.
    if (module || !tag.attributes.some((item) => item.name === 'defer' || item.name === 'async')) return built;
    this.waiting.push(built);
    return '';
  }

  private link(tag: Tag, html: string): string | undefined {
    const rel = new Set((value(tag, 'rel') ?? '').toLowerCase().split(/\s+/));
    const href = value(tag, 'href');
    if (href === undefined) return undefined;
    const target = targetOf(href, this.parts.root, this.parts.root);
    // A sheet that is fetched ahead and switched on by its own onload is a sheet too.
    const sheet = rel.has('stylesheet') || (rel.has('preload') && value(tag, 'as')?.toLowerCase() === 'style' && /stylesheet/i.test(value(tag, 'onload') ?? ''));
    if (!sheet || rel.has('alternate')) return target.kind === 'web' ? undefined : ''; // an icon, a file fetched ahead: a frame has no use for it
    if (target.kind === 'keep') return undefined;
    if (target.kind === 'web') {
      this.parts.notes.fromWeb(this.page, target.url);
      return target.url === href ? undefined : this.rewrite(tag, html, new Map([['href', target.url]]));
    }
    if (target.kind === 'outside') { this.parts.notes.left(this.page, href, 'outside'); return undefined; }
    const css = textOf(this.parts, target.name, href, this.page);
    if (css === undefined) return undefined;
    const media = rel.has('stylesheet') && !/this\.media/.test(value(tag, 'onload') ?? '') ? value(tag, 'media') : undefined;
    const id = value(tag, 'id');
    const kept = `${media ? ` media="${encodeAttribute(media)}"` : ''}${id ? ` id="${encodeAttribute(id)}"` : ''}`;
    return `<style${kept}>${buildCss(this.parts, css, target.name)}</style>`;
  }

  /** The attributes of any tag that name a file: src and the like, srcset, and url() in a style. */
  private attributes(tag: Tag, html: string): string | undefined {
    const changed = new Map<string, string>();
    for (const item of tag.attributes) {
      if (item.value === undefined) continue;
      let text: string | undefined;
      if (FILE_ATTRIBUTES.get(tag.name)?.includes(item.name)) text = builtIn(this.parts, item.value, this.page);
      else if (item.name === 'srcset' && (tag.name === 'img' || tag.name === 'source')) text = this.srcset(item.value);
      else if (item.name === 'style' && /url\(/i.test(item.value)) text = buildCss(this.parts, item.value, this.page);
      if (text !== undefined && text !== item.value) changed.set(item.name, text);
    }
    if (!changed.size) return undefined;
    return this.rewrite(tag, html, changed) + (tag.raw ? html.slice(tag.end, tag.raw.end) : '');
  }

  /** The opening tag with some attributes' text changed, everything else as it was written. */
  private rewrite(tag: Tag, html: string, changed: ReadonlyMap<string, string>): string {
    let text = '';
    let last = tag.start;
    for (const item of tag.attributes) {
      const now = changed.get(item.name);
      if (now === undefined) continue;
      text += `${html.slice(last, item.start)}${item.name}="${encodeAttribute(now)}"`;
      last = item.end;
    }
    return text + html.slice(last, tag.end);
  }

  /** "a.png 1x, b.png 2x": each address on its own, its size kept. */
  private srcset(text: string): string {
    const items: string[] = [];
    const next = /[\s,]*(\S+)/y;
    let at = 0;
    for (;;) {
      next.lastIndex = at;
      const match = next.exec(text);
      if (!match) return items.join(', ');
      at = next.lastIndex;
      let length = match[1].length;
      while (match[1][length - 1] === ',') length--;
      const ref = match[1].slice(0, length);
      let size = '';
      if (ref === match[1]) {
        const comma = text.indexOf(',', at);
        const end = comma === -1 ? text.length : comma;
        size = text.slice(at, end).trim();
        at = end;
      }
      if (ref) items.push(`${builtIn(this.parts, ref, this.page) ?? ref}${size ? ` ${size}` : ''}`);
    }
  }

  private otherPage(tag: Tag): void {
    const href = value(tag, 'href');
    if (href === undefined) return;
    const target = targetOf(href, this.parts.root, this.parts.root);
    if (target.kind !== 'file' || !/\.html?$/i.test(target.name)) return;
    if (target.name !== this.page) this.parts.notes.add(`${this.page} links to "${short(href)}". A dashboard is one page: put that part into the same page and show it on a click.`);
  }

  private frame(tag: Tag): void {
    const ref = value(tag, tag.name === 'object' ? 'data' : 'src');
    if (ref === undefined) return;
    const target = targetOf(ref, this.parts.root, this.parts.root);
    if (target.kind === 'web') this.parts.notes.fromWeb(this.page, target.url);
    else if (target.kind !== 'keep') this.parts.notes.add(`${this.page} shows "${short(ref)}" in a frame. A dashboard cannot show another file in a frame: put its content into the page.`);
  }

  private drawing(tag: Tag): void {
    const ref = value(tag, 'href') ?? value(tag, 'xlink:href');
    if (ref !== undefined && targetOf(ref, this.parts.root, this.parts.root).kind !== 'keep') {
      this.parts.notes.add(`${this.page} takes a drawing from "${short(ref)}". Put that drawing into the page itself.`);
    }
  }
}

/** An attribute's text; undefined when the tag has none ('' when it is written without a value). */
function value(tag: Tag, name: string): string | undefined {
  const item = tag.attributes.find((one) => one.name === name);
  return item ? item.value ?? '' : undefined;
}
