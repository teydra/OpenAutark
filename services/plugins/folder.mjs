// One plugin's folder read into what the store says of it: title, sentence, icon, and whether it has a page, runs a
// program or may use the internet. The reading is the app's (apps/desktop/src/runtime/plugins/folder.ts), so the list
// never says less than a person sees at install; test/folders holds both together.
// Where the app is patient with a folder half written, the store is not: a folder somebody offers to others has to work.
// So everything the app would report as a problem is a sentence in `refused` here, and what it would only pass over
// (an entry in plugin.json of the wrong kind) is a sentence in `hints`.
// Owns: this reading. Never: runs a file, follows an address, or decides about paths and sizes (rules.mjs).

import { pageTitle } from './page.mjs';
import { cleanText, code, LIMITS, line } from './rules.mjs';

const MAX_MANIFEST = 64 * 1024;
const MAX_PAGE = 8 * 1024 * 1024;
const ICON_NAME = /^[a-z0-9-]{1,40}$/i;

const shown = (text, max) => line(cleanText(text), max);

/**
 * `files`: a Map of path to bytes, `name`: the <name> part of the id. Returns {read, refused, hints}; `read` is what
 * plugins.json says: {title, about?, icon?, dashboard, program, internet}, also for a folder that is refused.
 */
export function readFolder(files, name) {
  const hints = [];
  const refused = [];
  const manifest = readManifest(files.get('plugin.json'), refused, hints);
  const program = files.has('plugin.ts') || files.has('plugin.js');
  const page = pageOf(manifest, files);
  // a program alone is a whole plugin; a page that was named or is there and does not work is a mistake all the same
  if (page.problem && !(program && page.none)) refused.push(page.problem);
  const pageWords = page.bytes ? pageTitle(page.bytes) : undefined;
  const title = line(manifest.title ?? (shown(pageWords ?? '', 80) || readableName(name)), LIMITS.title);
  // the app shows up to 80 once the plugin is installed, so a longer title would be judged in part only
  const long = manifest.title === undefined ? shown(pageWords ?? '', Infinity).length : manifest.titleLength;
  if (long > LIMITS.title) refused.push(`The title is ${long} characters long, and ${LIMITS.title} is the most. Shorten ${manifest.title === undefined ? `the \`<title>\` of ${code(page.name)}` : '"title" in `plugin.json`'}.`);
  const about = manifest.about === undefined ? undefined : line(manifest.about, LIMITS.about);
  const icon = manifest.icon !== undefined && ICON_NAME.test(manifest.icon) ? manifest.icon : undefined;
  const read = { title, ...(about ? { about } : {}), ...(icon ? { icon } : {}), dashboard: page.bytes !== undefined, program, internet: manifest.internet };
  return { read, refused, hints };
}

/** `my-day` → `My day`. */
function readableName(name) {
  const words = cleanText(name).replace(/[-_\s]+/g, ' ').trim() || name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function readManifest(bytes, refused, hints) {
  const none = { internet: false };
  if (bytes === undefined) return none;
  const broken = (what) => { refused.push(`\`plugin.json\` ${what}`); return none; };
  if (bytes.length > MAX_MANIFEST) return broken('is larger than 64 KB. Make it smaller.');
  let text;
  try { text = bytes.includes(0) ? undefined : new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not UTF-8 */ }
  if (text === undefined) return broken('is not plain text in UTF-8. Save it again with the encoding UTF-8.');
  if (text.trim() === '') return none;
  let json;
  try { json = JSON.parse(text); } catch { return broken('is not valid JSON, so nothing in it counts. Often a comma or a quote is missing or one too many.'); }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return broken('has to start with { and end with }.');
  const manifest = { internet: json.internet === true };
  if (json.internet !== undefined && typeof json.internet !== 'boolean') hints.push('`plugin.json`: "internet" has to be true or false, without quotes. As it is, the plugin gets no internet.');
  for (const [key, max] of [['title', 80], ['about', 400], ['icon', 300], ['dashboard', 500]]) {
    const value = json[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') { hints.push(`\`plugin.json\`: "${key}" has to be a text in quotes. As it is, it does not count.`); continue; }
    const words = key === 'title' || key === 'about' ? shown(value, max) : line(value, max);
    if (words) manifest[key] = words;
    if (words && key === 'title') manifest.titleLength = shown(value, Infinity).length;
  }
  return manifest;
}

/** The page the plugin shows: {bytes, name}, or {problem} with `none` when the folder simply has none. */
function pageOf(manifest, files) {
  const named = manifest.dashboard;
  if (named === undefined) {
    const page = ['dashboard.html', 'index.html'].find((name) => files.has(name));
    return page ? usable(files, page) : { none: true, problem: 'There is no page and no program in the folder. Add a file `index.html`, or name your page in `plugin.json`: `{ "dashboard": "page.html" }`.' };
  }
  const page = fileNamed(named);
  if (page === undefined || !/\.html?$/i.test(page)) return { problem: `\`plugin.json\`: "dashboard" has to name an HTML file in the plugin's folder, not ${code(named)}.` };
  if (!files.has(page)) return { problem: `\`plugin.json\` names ${code(named)} as the dashboard, but there is no such file in the folder. Check the spelling, small and capital letters too.` };
  return usable(files, page);
}

function usable(files, page) {
  const bytes = files.get(page);
  if (bytes.length > MAX_PAGE) return { problem: `${code(page)} is larger than 8 MB. Make it smaller.` };
  if (bytes.toString('latin1').trim() === '') return { problem: `${code(page)} is empty. Write your page into it.` };
  return { bytes, name: page };
}

/** The file in the folder that an address in plugin.json means, or undefined when it means something else (files.ts targetOf). */
function fileNamed(address) {
  const text = address.trim().replace(/[\t\r\n]/g, '');
  if (text === '' || /^[#?]/.test(text) || /^[\\/]{2}/.test(text) || /^[a-z][a-z0-9+.-]*:/i.test(text)) return undefined;
  const written = /^([^?#]*)/.exec(text)[1];
  let name = written;
  try { name = decodeURIComponent(written); } catch { /* a bare % is part of the name */ }
  if (name.includes('\0')) return undefined;
  const parts = [];
  for (const part of name.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return undefined;
  }
  return parts.join('/');
}
