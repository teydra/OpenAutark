// The title of a plugin's page, read as the app reads it (apps/desktop/src/runtime/plugins/html.ts and document.ts): its
// tags with the raw text inside <script>, <style> and the like, so that a <title> written in there is none.
// A copy on purpose: this program runs outside the app and imports nothing of it. The folders in test/folders hold both
// readings together; whoever changes one side runs them on the other.
// The text is a stranger's: every expression here runs once over it, without going back over what it has read.
// Owns: this reading. Never: loads anything a page names, or keeps the page.

const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']);
const NAMED = new Map(Object.entries({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }));

const decodeEntities = (text) => text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));?/gi, (whole, hex, decimal, name) => {
  if (name) return NAMED.get(name.toLowerCase()) ?? whole;
  const point = hex ? parseInt(hex, 16) : Number(decimal);
  return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
});

/** Every tag of `html`, in order: {name, closing, raw?}. */
export function* tagsOf(html) {
  let at = 0;
  while ((at = html.indexOf('<', at)) !== -1) {
    if (html.startsWith('<!--', at)) {
      const end = html.indexOf('-->', at + 2);
      if (end === -1) return;
      at = end + 3;
      continue;
    }
    const open = /<(\/?)([a-z][^\s/>]*)/iy;
    open.lastIndex = at;
    const match = open.exec(html);
    if (!match) {
      if (!/^<[!?/]/.test(html.slice(at, at + 2))) { at++; continue; }
      at = html.indexOf('>', at);
      if (at === -1) return;
      continue;
    }
    const tag = { name: match[2].toLowerCase(), closing: match[1] === '/' };
    const end = behindAttributes(html, open.lastIndex);
    if (end === undefined) return; // the text ends inside the tag: a browser drops it too
    at = end;
    if (!tag.closing && RAW.has(tag.name)) {
      const close = new RegExp(`</${tag.name}(?=[\\s/>])[^>]*>?`, 'gi');
      close.lastIndex = end;
      const found = close.exec(html);
      tag.raw = html.slice(end, found ? found.index : html.length);
      at = found ? close.lastIndex : html.length;
    }
    yield tag;
  }
}

/** The place behind the `>` of the tag whose attributes begin at `at`, or undefined when there is none. */
function behindAttributes(html, at) {
  const item = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*))?)?/y;
  for (;;) {
    item.lastIndex = at;
    if (!item.exec(html)) {
      const rest = /[\s/="']*>/y;
      rest.lastIndex = at;
      if (rest.test(html)) return rest.lastIndex;
      const end = html.indexOf('>', at);
      return end === -1 ? undefined : end + 1;
    }
    at = item.lastIndex;
  }
}

/** A page's bytes as text: by its byte order mark, else UTF-8, else the old Windows letters. */
function decodeText(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** The page's first <title> with words in it that does not belong to a drawing. */
export function pageTitle(bytes) {
  let drawing = 0;
  for (const tag of tagsOf(decodeText(bytes).replace(/^\ufeff/, ''))) {
    if (tag.name === 'svg') drawing += tag.closing ? -1 : 1;
    if (tag.closing || tag.name !== 'title' || drawing > 0) continue;
    const title = decodeEntities(tag.raw ?? '').replace(/\s+/g, ' ').trim();
    if (title) return title;
  }
  return undefined;
}
