// Owns: what an address condition matches (browser.wait, `waitFor.url`, the side browser's wait). Never: parses or opens a URL.

/** An address pattern: with * a whole-address pattern, otherwise a part of the address (both case-insensitive). */
export function urlMatcher(pattern: string): (url: string) => boolean {
  if (!pattern.includes('*')) { const low = pattern.toLowerCase(); return (url) => url.toLowerCase().includes(low); }
  const re = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i');
  return (url) => re.test(url);
}
