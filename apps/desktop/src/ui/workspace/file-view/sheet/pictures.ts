// Pictures that lie in a table's file (24.12.2026).
// Owns: which of them a page can draw, by their first bytes. Never: a picture out of the web, or its name as proof of its kind.

const starts = (bytes: Uint8Array, text: string, from = 0): boolean => {
  for (let at = 0; at < text.length; at++) if (bytes[from + at] !== text.charCodeAt(at)) return false;
  return true;
};

/** The picture as a Blob with its type; undefined for one no page draws (Windows' own EMF and WMF) or none at all. */
export function pictureOf(bytes: Uint8Array<ArrayBuffer> | undefined): Blob | undefined {
  if (!bytes?.length) return undefined;
  const type = starts(bytes, '\x89PNG') ? 'image/png' : starts(bytes, '\xff\xd8\xff') ? 'image/jpeg' : starts(bytes, 'GIF8') ? 'image/gif'
    : starts(bytes, 'BM') ? 'image/bmp' : starts(bytes, 'RIFF') && starts(bytes, 'WEBP', 8) ? 'image/webp'
      : /<svg[\s>]/.test(new TextDecoder().decode(bytes.subarray(0, 2_000))) ? 'image/svg+xml' : undefined;
  return type && new Blob([bytes], { type });
}

/** "2 charts are not shown here." */
export const notShown = (count: number, what: string): string => `${count} ${what}${count === 1 ? ' is' : 's are'} not shown here.`;
