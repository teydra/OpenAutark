// The style rules of a mail or a saved page (24.12.2026): each address in them is swapped for the picture or sheet that came in the
// same file, or for nothing. An address hidden from this reader by odd spelling is still not fetched: the page's policy
// (HTML_PAGE_CSP) lets none through.
// Owns: that swap. Never: fetches, or decides what the policy allows.

interface CssFiles {
  /** The data: address for a picture or font the rules name; null leaves it out. */
  picture(ref: string): string | null;
  /** The rules of a sheet they import, already swapped; null leaves it out. */
  sheet(ref: string): string | null;
}

const space = (sign: string | undefined): boolean => sign === ' ' || sign === '\n' || sign === '\t' || sign === '\r' || sign === '\f';
const plain = (ref: string): string => ref.replace(/\\([^0-9a-f\n])/gi, '$1').trim();

/** The end of the string that opens at `at` (its closing quote's place + 1); a line break ends a broken one. */
function stringEnd(css: string, at: number): number {
  const quote = css[at];
  let i = at + 1;
  while (i < css.length && css[i] !== quote && css[i] !== '\n') i += css[i] === '\\' ? 2 : 1;
  return Math.min(i + 1, css.length);
}

/** The address of a `url(` whose content begins at `at`, and where it ends. */
function readUrl(css: string, at: number): { ref: string; end: number } {
  let i = at;
  while (space(css[i])) i++;
  if (css[i] === '"' || css[i] === "'") {
    const close = stringEnd(css, i);
    const end = css.indexOf(')', close);
    return { ref: plain(css.slice(i + 1, close - 1)), end: end < 0 ? css.length : end + 1 };
  }
  const from = i;
  while (i < css.length && css[i] !== ')') i += css[i] === '\\' ? 2 : 1;
  return { ref: plain(css.slice(from, i)), end: Math.min(i + 1, css.length) };
}

export function rewriteCss(css: string, files: CssFiles): string {
  const out: string[] = [];
  const next = /\/\*|["']|url\(|@import\b|<!--|-->/gi;
  let at = 0;
  for (let match = next.exec(css); match; match = next.exec(css)) {
    out.push(css.slice(at, match.index));
    const found = match[0].toLowerCase();
    const after = match.index + found.length;
    if (found === '/*') { const close = css.indexOf('*/', after); at = close < 0 ? css.length : close + 2; } else if (found === '<!--' || found === '-->') at = after;
    else if (found === 'url(') {
      const { ref, end } = readUrl(css, after);
      const put = files.picture(ref);
      out.push(put ? `url("${put}")` : 'none');
      at = end;
    } else if (found === '@import') {
      let i = after;
      while (space(css[i])) i++;
      const string = css[i] === '"' || css[i] === "'";
      const close = string ? stringEnd(css, i) : 0;
      const { ref, end } = string ? { ref: plain(css.slice(i + 1, close - 1)), end: close } : /^url\($/i.test(css.slice(i, i + 4)) ? readUrl(css, i + 4) : { ref: '', end: i };
      const semi = css.indexOf(';', end);
      const media = css.slice(end, semi < 0 ? css.length : semi).trim();
      const sheet = ref ? files.sheet(ref) : null;
      if (sheet) out.push(media && /^[\w\s():,.-]{1,300}$/.test(media) ? `@media ${media}{${sheet}}` : sheet);
      at = semi < 0 ? css.length : semi + 1;
    } else { at = stringEnd(css, match.index); out.push(css.slice(match.index, at)); }
    next.lastIndex = at;
  }
  out.push(css.slice(at));
  return out.join('')
    .replace(/<(?=[/\w!])/g, '\\3c ') // the cleaning drops a whole sheet that holds a tag's start
    .replace(/\(\s{0,9}prefers-color-scheme\s{0,9}:\s{0,9}dark\s{0,9}\)/gi, '(min-width:99999px)'); // the paper is white in both themes
}
