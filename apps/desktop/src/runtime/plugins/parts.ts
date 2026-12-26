// What a plugin's page is made of besides its HTML: style sheets and scripts, turned into text that stands in the page
// itself, and the notes for whoever builds the plugin about what could not be built in.
// A style sheet brings its pictures, fonts and @import sheets along. In a script a picture or a sound that is named whole
// ("img/cat.png") becomes its data: address, because a bundler writes a picture that way; a name put together while the
// script runs cannot be found. A script that imports another file cannot run from inside a page: that is a note.
// Every pattern here reads a text once: where one place could be the start of a match, the search from it ends before the
// next such place. So a text twice as long takes twice the time, whatever stands in it (document.test.ts measures it).
// Owns: these texts and the wording of the notes. Never: reads a file except through PluginFiles, or changes a file.

import { dataAddress, dataSize, decodeText, folderOf, targetOf, type PluginFiles } from './files.ts';

const MEDIA = 'png|jpe?g|jfif|gif|webp|avif|svg|ico|bmp|mp3|wav|ogg|m4a|flac|mp4|webm|woff2?|ttf|otf';
/** One string of a script that is a media file's whole address. */
const MEDIA_STRING = new RegExp(`(["'\`])([^"'\`\\\\\\n\\r<>{}]{1,300}\\.(?:${MEDIA})(?:\\?[^"'\`\\\\\\s#]{0,80})?)\\1`, 'gi');
/** An import that stands on its own; what may stand between it and its "from" never runs into the next one. */
const IMPORT = /(?:^|[;}\n\r])[ \t]*(?:import|export)\b(?:(?:(?![;}\n\r][ \t]*(?:import|export)\b)[\s\w$*,{}]){0,20000}?\bfrom)?\s*(["'])((?:\.{1,2})?\/[^"'\n]{1,500})\1/g;
const IMPORT_CALL = /\bimport\s*\(\s*(["'`])((?:\.{1,2})?\/[^"'`\n]{1,500})\1/g;

/** A page with more faults than this gets no more sentences: nobody reads them, and each one is kept in memory. */
export const MAX_NOTES = 100;

/** The notes of one page: each sentence once, in the order they came up. */
export class Notes {
  private readonly said = new Set<string>();
  private readonly hosts = new Set<string>();
  private readonly web: boolean;

  /** `web`: the plugin asks for the web, so an address there is no note. */
  constructor(web: boolean) {
    this.web = web;
  }

  get list(): string[] { return [...this.said]; }

  add(note: string): void { if (this.said.size < MAX_NOTES) this.said.add(note); }

  /** `file` names `ref`, and it is not built in. */
  left(file: string, ref: string, why: 'missing' | 'outside' | 'too-big' | 'unreadable'): void {
    const name = short(ref);
    if (why === 'missing') this.add(`${file} uses "${name}", but there is no such file in the plugin's folder.`);
    else if (why === 'outside') this.add(`${file} uses "${name}", which is outside the plugin's folder. Copy that file into the folder.`);
    else if (why === 'too-big') this.add(`"${name}" in ${file} is left out: a dashboard can hold 8 MB with everything in it. Make the file smaller.`);
    else this.add(`${file} uses "${name}", but that file cannot be read.`);
  }

  /** `file` loads something from the web: one note for each website. */
  fromWeb(file: string, url: string): void {
    if (this.web || this.said.size >= MAX_NOTES) return;
    const host = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1] ?? short(url);
    if (this.hosts.has(host)) return;
    this.hosts.add(host);
    this.add(`${file} loads from the web (${short(host)}), which is off for this plugin. Put the file into its folder, or write "internet": true into plugin.json.`);
  }
}

/** An address for a note: one short line. */
export function short(text: string): string {
  const line = text.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

export interface PageParts {
  files: PluginFiles;
  notes: Notes;
  /** The folder of the page in the plugin: what an address starting with `/` counts from. */
  root: string;
}

/** What `ref` in `file` becomes: a data: address, the web address, or undefined (it stays as it is written). */
export function builtIn(parts: PageParts, ref: string, file: string, from = folderOf(file)): string | undefined {
  const target = targetOf(ref, from, parts.root);
  if (target.kind === 'keep') return undefined;
  if (target.kind === 'web') { parts.notes.fromWeb(file, target.url); return target.url; }
  if (target.kind === 'outside') { parts.notes.left(file, ref, 'outside'); return undefined; }
  const read = parts.files.bytes(target.name);
  if ('why' in read) { parts.notes.left(file, ref, read.why); return undefined; }
  if (!parts.files.take(dataSize(read.bytes))) { parts.notes.left(file, ref, 'too-big'); return undefined; }
  const address = dataAddress(target.name, read.bytes);
  return address.startsWith('data:image/svg') ? address + target.part : address; // #name picks a drawing inside an SVG
}

const QUOTED = `"[^"\\n]*"|'[^'\\n]*'`;
const ADDRESS = `url\\(\\s*(${QUOTED}|[^()"'\\s]+)\\s*\\)`;
/** A comment (one without an end takes the rest), an @import with its conditions, or an address. */
const CSS_REF = new RegExp(`/\\*[^]*?(?:\\*/|$)|@import\\s*(?:${ADDRESS}|(${QUOTED}))([^;{}@]*)(?:;|$)|${ADDRESS}`, 'gi');
/** An address as it is meant: without its quotes and backslashes. */
const plainCss = (text: string): string => text.replace(/^(["'])([^]*)\1$/, '$2').replace(/\\([^0-9a-f\n])/gi, (_whole, char: string) => char);

/** A style sheet with everything it names built in. `file`: whose text it is; an address in it counts from there. */
export function buildCss(parts: PageParts, css: string, file: string): string {
  const web: string[] = [];
  const body = sheet(parts, css, file, web, [file]);
  // An @import only counts at the very top, wherever the sheet that wrote it ended up.
  return [...web, body].join('\n').replace(/<\/style/gi, () => '<\\/style');
}

function sheet(parts: PageParts, css: string, file: string, web: string[], open: string[]): string {
  return css.replace(/^\s*@charset[^;]*;/i, '').replace(CSS_REF, (whole, a?: string, b?: string, rest?: string, named?: string) => {
    if (named !== undefined) {
      const address = builtIn(parts, plainCss(named), file);
      return address === undefined ? whole : `url("${address.replace(/["\\\n]/g, encodeURIComponent)}")`;
    }
    const written = a ?? b;
    if (written === undefined) return whole; // a comment
    const imported = plainCss(written);
    const limits = (rest ?? '').trim();
    const target = targetOf(imported, folderOf(file), parts.root);
    if (target.kind === 'keep') return whole;
    if (target.kind === 'web') {
      parts.notes.fromWeb(file, target.url);
      web.push(`@import url("${target.url.replace(/["\\\n]/g, encodeURIComponent)}")${limits ? ` ${limits}` : ''};`);
      return '';
    }
    if (target.kind === 'outside') { parts.notes.left(file, imported, 'outside'); return ''; }
    if (open.includes(target.name)) return ''; // two sheets that import each other
    const text = textOf(parts, target.name, imported, file);
    return text === undefined ? '' : limited(sheet(parts, text, target.name, web, [...open, target.name]), limits);
  });
}

/** The conditions behind an @import (layer, supports, screen sizes) around the text that takes its place. */
function limited(css: string, limits: string): string {
  let rest = limits;
  let text = css;
  const wrap: string[] = [];
  const layer = /^layer(?:\(([^)]*)\))?(?=\s|$)/i.exec(rest);
  if (layer) { wrap.push(`@layer ${layer[1] ?? ''}`); rest = rest.slice(layer[0].length).trim(); }
  const supports = /^supports\(((?:[^()]|\([^()]*\))*)\)/i.exec(rest);
  if (supports) { wrap.push(`@supports (${supports[1]})`); rest = rest.slice(supports[0].length).trim(); }
  if (rest) wrap.push(`@media ${rest}`);
  for (const head of wrap) text = `${head}{${text}\n}`;
  return text;
}

/** The text of the file `name`, counted against what the page may weigh; a note when it is not there. */
export function textOf(parts: PageParts, name: string, ref: string, file: string): string | undefined {
  const read = parts.files.bytes(name);
  if ('why' in read) { parts.notes.left(file, ref, read.why); return undefined; }
  if (!parts.files.take(read.bytes.length)) { parts.notes.left(file, ref, 'too-big'); return undefined; }
  return decodeText(read.bytes).replace(/^\ufeff/, '');
}

/**
 * A script's text for between <script> and </script>. `file`: whose text it is, for the notes and for what counts from it;
 * `module`: only there an import stands on its own.
 */
export function buildScript(parts: PageParts, code: string, file: string, module: boolean): string {
  const imports = [...(module ? code.matchAll(IMPORT) : []), ...code.matchAll(IMPORT_CALL)];
  if (imports.length) {
    const names = [...new Set(imports.map((match) => `"${short(match[2])}"`))];
    parts.notes.add(`${file} imports ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ''}. A dashboard's script has to be one file: put the code together, or build it into one file.`);
  }
  const named = code.replace(MEDIA_STRING, (whole, quote: string, ref: string) => {
    for (const from of new Set([parts.root, folderOf(file)])) { // a page's address first, then the script's own (import.meta.url)
      const target = targetOf(ref, from, parts.root);
      if (target.kind !== 'file') return whole;
      const read = parts.files.bytes(target.name);
      if ('why' in read) continue;
      if (parts.files.take(dataSize(read.bytes))) return quote + dataAddress(target.name, read.bytes) + quote;
      parts.notes.left(file, ref, 'too-big');
      return whole;
    }
    return whole;
  });
  return named;
}

/**
 * The text of the script file `name` so that nothing in it ends the <script> it stands in or starts a comment in the HTML.
 * Its last line tells the browser the file's name, so an error reads "app.js:3" and not a line of the built page.
 */
export function insideScript(code: string, name: string): string {
  const safe = code.replace(/^\s*<!--/, () => '//').replace(/<\/script/gi, (match) => `<\\/${match.slice(2)}`).replace(/<!--/g, () => '\\x3C!--');
  return /\/\/[#@]\s*sourceURL=/.test(safe) ? safe : `${safe}\n//# sourceURL=${encodeURI(name.toWellFormed())}\n`;
}
