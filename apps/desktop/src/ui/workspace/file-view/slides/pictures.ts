// What kind of picture bytes are, by the bytes themselves (24.12.2026): a page shows a picture only with its type, and the name
// in the file is often wrong. Windows' own drawings (EMF, WMF) and TIFF are none a page can draw.
// Owns: bytes to a picture the page can show, or null; the types of sound and film by their name; the pictures of one file, taken
// out when they are asked for. Never: draws.

import type { Zip } from '../unzip.ts';
import type { Deck } from './model.ts';

const starts = (bytes: Uint8Array, ...signs: number[]): boolean => signs.every((sign, at) => bytes[at] === sign);
const words = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));

function typeOf(bytes: Uint8Array): string | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(bytes, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(bytes, 0x42, 0x4d)) return 'image/bmp';
  if (words(bytes, 0, 4) === 'RIFF' && words(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (words(bytes, 4, 12) === 'ftypavif') return 'image/avif';
  const head = new TextDecoder().decode(bytes.subarray(0, 4_000));
  return /^\ufeff?\s*</.test(head) && head.includes('<svg') ? 'image/svg+xml' : null;
}

/** A picture for an <img>, where an SVG runs no script and loads nothing. */
function pictureOf(bytes: Uint8Array<ArrayBuffer>): Blob | null {
  const type = typeOf(bytes);
  return type ? new Blob([bytes], { type }) : null;
}

const MEDIA: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', mpg: 'video/mpeg', mpeg: 'video/mpeg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', wma: 'audio/x-ms-wma', aac: 'audio/aac',
};

/** The type of a video or a sound by its name; null: it is neither. */
export function mediaType(name: string): string | null {
  const end = /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(MEDIA, end) ? MEDIA[end]! : null;
}

export type Shelf = Pick<Deck, 'picture' | 'media'>;

/** Read each picture or film once and keep it for coming back to the slide. One archive and one queue: even a hundred pictures
 * coming into view at once share the file's byte limit and never start a hundred inflaters on the phone. */
export function shelfOf(zip: Pick<Zip, 'read'>): Shelf {
  const kept = new Map<string, Promise<Blob | null>>();
  let ready = Promise.resolve();
  const take = (part: string, mime?: string): Promise<Blob | null> => {
    const key = (mime ? 'film:' : 'picture:') + part;
    const saved = kept.get(key);
    if (saved) return saved;
    const load = ready.then(async () => {
      const data = await zip.read(part);
      if (!data) return null;
      return mime ? new Blob([data], { type: mime }) : pictureOf(data);
    });
    ready = load.then(() => undefined, () => undefined);
    kept.set(key, load);
    return load;
  };
  return {
    picture: (part) => part ? take(part).catch(() => null) : Promise.resolve(null),
    media: async (part) => {
      const mime = mediaType(part);
      const blob = mime ? await take(part, mime) : null;
      return mime && blob ? { name: part.split('/').pop()!, mime, blob } : null;
    },
  };
}
