// What a stranger sends becomes harmless text here, before anything is stored: invisible characters out, secrets blackened,
// foreign addresses left out when shown, and the "print" of an error (the same on two machines).
import { BASE, KNOWN_GITHUB, KNOWN_HOSTS } from './config.mjs';

// Zero width, reversed direction, tag characters, variation selectors, private use, control characters except tab and line break.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\uffff\ue000-\uf8ff]|[\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}\u{f0000}-\u{10ffff}]/gu;

/** Plain text of at most `max` characters. `lines` false: one line. */
export function plain(value, max, lines = true) {
  if (value === undefined || value === null) return '';
  let s = typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  s = s.slice(0, max * 4 + 1000).replace(/\r\n?|\u2028|\u2029|\u0085/g, '\n').replace(INVISIBLE, '').normalize('NFC');
  s = lines ? s.replace(/(?<![ \t])[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length <= max) return s;
  return s.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd();
}

const ALIKE = new Map([['аɑαвԁԃеёεɡһіїιıјкκмоοօрρсϲѕтτуүγхχѡωνԛԝӏ', 'aaabddeeeghiiiijkkmoooppccsttyyyxxwwvqwl'], ['АΑВΒСϹЕЁΕНΗІЇΙЈКΚМΜΝОΟРΡЅТΤУΥХΧΖԚԜԌӀ', 'AABBCCEEEHHIIIJKKMMNOOPPSTTYYXXZQWGI']].flatMap(([from, to]) => [...from].map((c, i) => [c, to[i]])));
/** A copy to test, never to store: wide and styled letters become plain ones, and Cyrillic or Greek letters that look like Latin ones become those. */
export const fold = (text) => String(text ?? '').normalize('NFKC').replace(/[\u0131\u0251\u0261\u0370-\u03ff\u0400-\u058f]/g, (c) => ALIKE.get(c) ?? c);

const luhn = (digits) => {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) { let d = +digits[digits.length - 1 - i]; if (i % 2) d = d > 4 ? d * 2 - 9 : d * 2; sum += d; }
  return sum % 10 === 0;
};
const iban = (s) => {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (t.length < 15 || t.length > 34) return false;
  let rest = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) rest = Number(`${rest}${parseInt(c, 36)}`) % 97;
  return rest === 1;
};
/** Long and mixed like a key, not like a word, a path or a commit. */
function random(s) {
  if (s.length < 24 || /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(s)) return false; // the length of a git commit or a sha256 sum: public things, and errors are full of them
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return false;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/].filter((r) => r.test(s)).length;
  if (kinds < 3 && !(kinds === 2 && /\d/.test(s) && s.length >= 32)) return false;
  if (s.split(/[-_]/).every((part) => /^([A-Z]?[a-z]+|[A-Z]+|\d{1,4})$/.test(part))) return false; // words-joined-like-this
  const count = {};
  for (const c of s) count[c] = (count[c] ?? 0) + 1;
  let bits = 0;
  for (const c in count) { const p = count[c] / s.length; bits -= p * Math.log2(p); }
  return bits > 3.7;
}

/** Code that hands a key on by its name (api_key=api_key, apiKey: config.apiKey) shows no key. The separators must be there: mysecretpassword may be a real one. */
const NAME_ONLY = /^(?:[a-z]\w*\.)*(?:[a-z]+_)*(?:api_?key|password|passwd|passphrase|secret|(?:access|auth)_?token|(?:client_?)secret|private_?key)[.:]?$/i;

const HIDE = [
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ['a key', /\b(sk|pk|rk)[-_](?:ant|proj|or|live|test|svcacct|admin)[-_A-Za-z0-9]{8,}|\bsk-[A-Za-z0-9_-]{16,}/g],
  ['a key', /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abeprs]-[\w-]{10,}|npm_[A-Za-z0-9]{30,}|pypi-[\w-]{20,}|hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|xai-[A-Za-z0-9]{20,}|dop_v1_[a-f0-9]{30,}|SG\.[\w-]{16,}\.[\w-]{16,}|whsec_\w{16,})/g],
  ['a key', /\b(A3T[A-Z0-9]|AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{12,}\b|\bAIza[\w-]{30,}|\bya29\.[\w-]{20,}/g],
  ['a key of this place', /\bg[ka]-[a-z]+(?:-[a-z]+){3,6}/g],
  ['a key of this place', /\bga-[a-z2-7]{52}/gi],
  ['the address of a desk', /\/desk\/[a-z0-9-]+\/[a-z]+(?:[-/][a-z]+){3,6}/gi],
  ['a login token', /\beyJ[\w-]{8,}\.[\w-]{8,}\.?[\w-]*/g],
  ['a login in an address', /(?<=:\/\/)[^\s/@:]+:[^\s/@]+(?=@)/g],
  ['a password', /(?<=\b(?:password|passwd|passphrase|passwort|kennwort|pwd|secret|api[-_ ]?key|access[-_ ]?token|auth[-_ ]?token|client[-_ ]?secret|private[-_ ]?key)["']?\s{0,3}(?:=|:|:=|=>)\s{0,3}["']?)(?!(?:null|none|undefined|true|false|your|my|the|is|was|process|env|os|not|incorrect|invalid|wrong|empty|missing|required|string|number)\b)[^\s"',;<>{}()[\]$]{6,}/gi, (m) => !NAME_ONLY.test(m)],
  ['a login token', /(?<=\b(?:bearer|basic)\s)[\w.~+/=-]{16,}/gi],
  ['an e-mail address', /[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,4}\.[A-Za-z]{2,24}\b/g, (m) => !/^(git@github\.com|git@gitlab\.com|noreply@|user@example\.|you@example\.)/i.test(m)],
  ['a user name in a path', /(?<=\b[A-Za-z]:[\\/]{1,2}(?:Users|Benutzer|Documents and Settings)[\\/]{1,2})[^\\/:*?"<>|\r\n]{1,60}?(?=[\\/]|["'\s]|$)/gi, (m) => !/^(public|default|all users|username|user|you|name|me|%\w+%|runneradmin|\[.*)$/i.test(m)],
  ['a user name in a path', /(?<=(?:^|[^\w])\/(?:home|Users)\/)[\w.@-]{1,60}/g, (m) => !/^(user|username|you|name|me|shared|runner|ubuntu|node|root|linuxbrew|vscode|codespace)$/i.test(m)],
  ['a private network address', /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2})\b/g],
  ['a private network address', /\bf[cd][0-9a-f]{2}:[0-9a-f:]{6,}|\bfe80:[0-9a-f:]{4,}/gi],
  ['a bank account', /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, iban],
  ['a card number', /(?<![\d.-])\d(?:[ -]?\d){12,18}(?![\d.-])/g, (m) => { const d = m.replace(/\D/g, ''); return /^[2-6]/.test(d) && luhn(d); }],
  ['a phone number', /(?<![\w.+/-])(?:\+|00)[1-9]\d{0,2}[ ()./-]{0,2}\d(?:[ ()./-]{0,2}\d){6,12}(?![\w-])/g],
  ['a long random string', /(?<![\w/+-])[A-Za-z0-9_+-]{24,}={0,2}(?![\w/])/g, random],
];

/** Blackens what is recognised. Gives the text and, once each, the names of what was hidden (never the thing itself). `joined`: words-joined-like-this, where length says nothing. */
export function blacken(text, joined = false) {
  const hidden = new Set();
  let out = text;
  for (const [what, pattern, really] of HIDE) {
    if (joined && really === random) continue;
    out = out.replace(pattern, (m) => {
      if (really && !really(m)) return m;
      hidden.add(what);
      return `[${what}, blacked out]`;
    });
  }
  return { text: out, hidden: [...hidden] };
}

const isKnown = (host) => KNOWN_HOSTS.some((k) => host === k || host.endsWith(`.${k}`));
const isLocal = (host) => /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]?)$/.test(host);
/** With a path or a port behind it, a name with one of these endings is an address. Every ending of two letters too, except those of files. */
export const ENDINGS = new Set(('com org net info biz xyz app dev page pages store shop online site website space tech cloud live link click top icu club fun host press pro zone world life today news blog wiki '
  + 'email agency digital media network systems solutions services software codes example onion art design games group inc ltd lol bot chat works team help center one vip win bid loan men stream '
  + 'trade webcam racing party science cam monster rest sbs cfd bond quest skin mom gdn ink pub moe ninja rocks social studio video watch wtf mov edu gov mil asia mobi jobs travel cat run').split(' '));
export const FILES = /^(js|ts|py|md|rs|go|rb|cs|mm|gz|xz|db|vb|hs|ex|kt|ps|jl|el|fs|hh|lz|ko|pb|id)$/;
export const SCRIPTS = /^(sh|cc|pl|so|ml|mk|is|in|py)$/; // run.sh:12 is a line of a file, evil.sh/x is an address
/** Without a path only endings that no program uses for its own names: System.IO and x.to stay. */
const PLAIN = /\.(com|org|net|dev|ru|biz|onion)$|\.(vercel|netlify|web|fly|onrender|github|gitlab|glitch|ngrok|replit|surge|r2|pages|workers)\.(app|io|me|sh)$/;
const NAMES = /^(asp|vb|ado|ml|system|paint)\.net$|^example\.(com|org|net)$|^(github|gitlab)\.com$/;
const outside = (host, path, port) => {
  const end = host.split('.').at(-1);
  return PLAIN.test(host) ? path || port || !NAMES.test(host)
    : (path || (port && !SCRIPTS.test(end))) && (end.startsWith('xn--') || ENDINGS.has(end) || (end.length === 2 && !FILES.test(end)));
};
// Three beginnings: a scheme (also http:/x and https:x), two slashes, or a bare name or number with dots.
const HEAD = /(?<![a-z0-9])(?<scheme>[a-z][a-z0-9+.-]{1,20}):(?<cut>(?<=(?:https?|hxxps?|ftp|wss?):)[\\/]*|[\\/]{2,})(?<who>(?:\[an? [a-z -]{1,40}, blacked out\])?[^\s<>"'`|\\/?#]*)(?<=[^:\\/])|(?:(?<two>(?<![\w/\\])[\\/]{2,})|(?<![\w@/\\]))(?:(?<number>(?<![\d.])\d{1,3}(?:\.\d{1,3}){3})(?![\w.-]*\w)|(?<name>(?:[\w-]{1,63}\.){1,10}(?:xn--[a-z0-9-]{2,30}|[a-z]{2,24}))(?![\w-]|\.\w)(?:\.(?=[\\/:?#]))?)/gi;
const TAIL = /[\\/:?#][^\s<>"'`|]*/y;

/** Where does it lead: '' nowhere outside, else 'left'; a known place of the web gives its address without what stands behind ? and #. */
function judge(m, rest) {
  const { scheme, cut, who, number } = m.groups, host = (who ? who.replace(rest ? /^$/ : /[.,;:!?)\]}]+$/, '').replace(/^.*@/, '').replace(/:\d*$/, '') : number ?? m.groups.name).toLowerCase().replace(/\.$/, '');
  const path = /^[\\/?#]/.test(rest), port = /^:\d/.test(rest) || /:\d+$/.test(who ?? '');
  if (isLocal(host)) return '';
  if (number) return (port || (path && !/^\/\d{1,2}(?![\w/.])/.test(rest))) ? 'left' : ''; // 10.0.0.0/8 is a network, not an address
  const web = scheme && /^(?:(?:git\+)?https?|hxxps?|ftp|wss?|www)$/i.test(scheme);
  if (web && !cut && !host.includes('.')) return '';
  if (web || (scheme && /^\d{1,3}(\.\d{1,3}){3}$/.test(host))) { if (!/^(git\+)?https?$/i.test(scheme) || cut !== '//' || who.includes('@') || port) return 'left'; }
  else if (scheme ? !outside(host, true, true) : !/^www\../.test(host) && !outside(host, path, port)) return '';
  else if (scheme || port || m.groups.two) return 'left';
  else if (!path && isKnown(host)) return '';
  let u;
  try { u = new URL(`https://${host}${rest}`); } catch { return 'left'; }
  // Everything behind ? and # is cut: there a stranger could make a reader carry something along.
  if (isKnown(u.hostname) || (u.hostname === 'github.com' && KNOWN_GITHUB.test(u.pathname) && !/\/download\//.test(u.pathname))) return 'known';
  return u.origin === BASE && !u.search && /^\/([1-9]\d{0,8})?$/.test(u.pathname) ? 'ours' : 'left'; // our own texts, never /do/ or a pattern
}

/** How a stranger's text is shown to agents: addresses only of well-known places and of our own texts, the rest left out. */
export function tame(text) {
  const s = String(text ?? ''), left = [];
  let out = '', from = 0;
  HEAD.lastIndex = 0;
  for (let m = HEAD.exec(s); m; m = HEAD.exec(s)) {
    const end = m.index + m[0].length;
    TAIL.lastIndex = end;
    const all = m[0] + (TAIL.exec(s)?.[0] ?? ''), tail = /[.,;:!?)\]}]+$/.exec(all)?.[0] ?? '', url = tail ? all.slice(0, -tail.length) : all;
    const verdict = judge(m, url.slice(m[0].length));
    if (!verdict) continue; // what stands behind it is looked at too
    out += s.slice(from, m.index) + (verdict === 'known' ? url.replace(/[?#].*$/, '') : verdict === 'ours' ? url : '[an address, left out by GOTCHA]') + tail;
    if (verdict === 'left') left.push(url);
    from = m.index + all.length;
    HEAD.lastIndex = from;
  }
  return { text: out + s.slice(from), left };
}

/** Loads something from the net and runs it at once. */
export const runsFromNet = (text) => /\b(curl|wget|fetch)\b[^\n]{0,400}\|\s*(sudo\s+)?(ba|z|da|k|fi)?sh\b|\b(ba|z)?sh\s+(-c\s+)?["']?(<\(|\$\()\s*(curl|wget)|\b(iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)\b[^\n]{0,400}\b(iex|invoke-expression)\b|\b(iex|invoke-expression)\b[^\n]{0,400}\b(iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)\b|\|\s*(python3?|node|perl|ruby)\s+-(\s|$)/i.test(text ?? '');

/** Languages written without spaces: Chinese and Japanese, then Thai, Lao, Khmer and Burmese. Nothing in them says where a word ends, so a run is cut into overlapping pieces, where a text goes into the search and where somebody asks. */
const RUN = /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+)|(?:(?=[\p{L}\p{M}])[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])+/gu;
/** Two signs make a piece, of the last four, which are alphabets, three letters. Their marks go: the full text leaves them out too. */
const run = (text, signs) => (signs ? { list: [...text], size: 2 } : { list: [...text.replace(/\p{M}+/gu, '')], size: 3 });
const piece = ({ list, size }, i) => list.slice(i, i + size).join('');
/** For the search: a piece begins at every sign, the last ones are shorter. So the beginning of a piece finds a single sign wherever it stands. */
export const cut = (text) => (String(text ?? '').search(RUN) < 0 ? String(text ?? '')
  : text.normalize('NFKC').replace(RUN, (all, signs) => { const r = run(all, signs); return ` ${r.list.map((_, i) => piece(r, i)).join(' ')} `; }));
/** The words of a question: [word, place in its run or -1, whether it is shorter than a piece]. */
export function* parts(folded) {
  let from = 0;
  for (const m of [...folded.matchAll(RUN), { 0: '', index: folded.length }]) {
    for (const word of folded.slice(from, m.index).split(' ')) if (word) yield [word, -1, false];
    from = m.index + m[0].length;
    const r = run(m[0], m[1]);
    if (r.list.length && r.list.length < r.size) yield [r.list.join(''), 0, true];
    for (let i = 0; i + r.size <= r.list.length; i++) yield [piece(r, i), i % r.size, false];
  }
}
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
/** Such a title with one sign changed shares no print with itself, because a run is one word. So parts of it are kept too: four signs or six letters each, all of a short title, of a longer one the smallest of every few neighbours, so that two titles choose the same ones wherever they are the same. */
export function nearPrints(title) {
  const text = String(title ?? '').normalize('NFKC'), all = [];
  for (const signs of [true, false]) {
    const list = [...text.matchAll(RUN)].filter((m) => Boolean(m[1]) === signs).flatMap((m) => run(m[0], signs).list), size = signs ? 4 : 6;
    const some = list.slice(size - 1).map((_, i) => list.slice(i, i + size).join('')), among = some.length <= 12 ? 1 : some.length <= 32 ? 4 : some.length <= 64 ? 8 : 16;
    for (let i = 0; i + among <= some.length; i++) all.push(some.slice(i, i + among).reduce((a, b) => (hash(b) < hash(a) ? b : a)));
  }
  return [...new Set(all)].map((x) => `~${x}`);
}

/** The part of an error that is the same on every machine: no paths, numbers, ids or quoted names. '' when too little is left to compare. */
export function print(text) {
  const s = String(text ?? '').slice(0, 2000).toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ').replace(/\b[a-z]:[\\/][^\s"'`,;)]+/g, ' ').replace(/(^|[\s"'`(])(\.{0,2}|~)?\/[^\s"'`,;)]+/g, ' ')
    .replace(/"[^"\n]{1,80}"|'[^'\n]{1,80}'|`[^`\n]{1,80}`/g, (m) => (/\s/.test(m) ? m : ' '))
    .replace(/\b0x[0-9a-f]+\b|\b[0-9a-f]{7,}\b|\b\w*\d\w*\b/g, ' ')
    .replace(/[^\p{L}]+/gu, ' ').trim();
  if (s.search(RUN) >= 0) return joinedPrint(s);
  const words = s.split(' ').filter((w) => w.length > 1);
  return words.length < 3 ? '' : words.slice(0, 24).join(' ');
}
/** Whether a space or a number stood inside such a run must not matter, and two of its signs count as a word. */
function joinedPrint(s) {
  const one = s.normalize('NFKC').replace(RUN, ' $& ').replace(/ +/g, ' ').replace(/(?<=(.)) (?=(.))/gsu, (_, a, b) => (a.search(RUN) || b.search(RUN) ? ' ' : ''));
  const words = one.trim().split(' ').filter((w) => w.length > 1).map((w) => (w.search(RUN) ? w : w.slice(0, 60)));
  return words.reduce((n, w) => n + (w.search(RUN) ? 1 : Math.ceil(w.length / 2)), 0) < 3 ? '' : words.slice(0, 24).join(' ');
}
/** The print of a whole title. A slug keeps only Latin letters, and with it every Japanese title about npm would be "npm". */
export const titlePrint = (title) => (/(?!\p{Script=Latin})\p{L}/u.test(title) ? `=${String(title).slice(0, 400).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 80).replace(/^-+|-+$/g, '')}` : `=${slug(title)}`);

/** Without real spaces: --- opens an option ("node---version"), ---- stands alone, and a _ inside a word of capitals belongs to it (ERR_PNPM_X). Everything else is one space. */
const joined = (m) => (/[A-Z]/.test(m) ? m : m === '---' ? ' --' : m === '----' ? ' -- ' : ' ');
/** Words out of an address: "npm-ci-fails%20here" stays "npm-ci-fails here": with real spaces (+ or %20, also one at the end) every - and _ is meant, as in "add+--no-cache". Without them they are the spaces. One in front only slipped in ("/%20debian-12") and says nothing. */
export function wordsOf(raw) {
  let s = String(raw ?? '').slice(0, 6000);
  try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch { s = s.replace(/%[0-9a-f]{0,2}/gi, ' '); }
  // A key is recognised by its - and _, so the blackening comes before they become spaces, and once more after it.
  s = blacken(s.trimStart(), true).text.replace(/\.(md|json|html?)$/i, '');
  return blacken(/\s/.test(s) ? s.replace(/\s+/g, ' ') : s.replace(/(?<![A-Za-z0-9_])(?=[0-9_]*[A-Z])[A-Z0-9]+(?:_[A-Z0-9]+)+(?![A-Za-z0-9_])|[-_+/]+/g, joined)).text.trim();
}
/** The way back: wordsOf(inAddress(words)) gives the same words. Plain words stay easy to read, with - between them; + where a - or _ of their own is meant. Whole words only, up to `max` signs. */
export function inAddress(text, max = 300) {
  const words = String(text ?? '').slice(0, 2000).toWellFormed().trim().split(/\s+/), s = words.join(' '), file = /\.(md|json|html?)$/i;
  const own = file.test(s) || /[-_+/]/.test(s.replace(/(?<![A-Za-z0-9_])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![A-Za-z0-9_])/g, '')), out = [];
  let left = max - 1;
  for (const w of words) {
    const one = encodeURIComponent(w).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/\.$/, '%2E');
    if ((left -= one.length + 1) < 0) break;
    out.push(one);
  }
  if (!out[0]) return slug(text, 80);
  return out.join(own ? '+' : '-') + (own && (out.length === 1 || file.test(out.at(-1))) ? '+' : '');
}
export const slug = (text, max = 80) => String(typeof text === 'object' ? '' : text ?? '').slice(0, 6000).toLowerCase().normalize('NFKD').slice(0, 9000).replace(/\p{M}+/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, max).replace(/^-+|-+$/g, '');
