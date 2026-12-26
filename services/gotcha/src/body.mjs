// Reads what somebody sends: never more than the limit, as JSON, as a form, or as JSON that does not say so.
import { SIZE } from './config.mjs';

/** @returns the text of what was sent, or null when it is too big. Stops reading there, however much is coming. */
export async function sent(request) {
  if (Number(request.headers.get('content-length')) > SIZE.body) return null;
  if (!request.body) return '';
  const parts = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > SIZE.body) return null;
    parts.push(chunk);
  }
  return new Blob(parts).text();
}
/** JSON, a form, or JSON that was sent without saying so. undefined: not to be read. */
export async function readBody(request, text) {
  const type = request.headers.get('content-type') ?? '';
  if (/^\s*[[{]/.test(text) || /json/i.test(type)) return text.trim() ? parseJson(text) : {};
  if (/multipart\/form-data/i.test(type)) {
    try { return Object.fromEntries([...await new Response(text, { headers: { 'content-type': type } }).formData()].filter(([, v]) => typeof v === 'string')); } catch { return undefined; }
  }
  return Object.fromEntries(new URLSearchParams(text));
}

/** Nobody's text has 40 lists in each other, and turning them into words would break us. */
function tooDeep(text) {
  let deep = 0, inside = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inside) { if (c === 92) i++; else if (c === 34) inside = false; } else if (c === 34) inside = true;
    else if (c === 91 || c === 123) { if (++deep > 40) return true; } else if (c === 93 || c === 125) deep--;
  }
  return false;
}
/** An object with a toString of its own cannot be turned into words any more: these two names never come in. */
const harmless = (name, value) => (name === 'toString' || name === 'valueOf' ? undefined : value);
/** Raw line breaks and tabs inside a text become what JSON wants there. One walk through it: a pattern took over a second for 39,000 bytes of \". */
function mended(text) {
  let out = '', from = 0, inside = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i), next = text.charCodeAt(i + 1);
    if (c === 34) inside = !inside;
    else if (!inside) continue;
    else if (c === 92) { if (next !== 10 && next !== 13) i++; } else if (c === 9 || c === 10 || (c === 13 && next === 10)) {
      out += text.slice(from, i) + (c === 9 ? '\\t' : '\\n');
      if (c === 13) i++;
      from = i + 1;
    }
  }
  return out + text.slice(from);
}
/** Broken JSON is most often a raw line break inside a text: that one is repaired. */
export function parseJson(text) {
  if (tooDeep(text)) return undefined;
  const read = (s) => (/toString|valueOf|\\u/.test(s) ? JSON.parse(s, harmless) : JSON.parse(s));
  try { return read(text); } catch { /* one more try */ }
  try { return read(mended(text)); } catch { return undefined; }
}
