// The one rule for what is a secret by its name (Einfach-Runde 2 point 11, 30.11.2026). Six masks had drifted apart:
// `otp`, `nonce` and `state` were hidden in the person's side tabs but shown in an agent's own browser. Now every place
// asks here, naming where the name stands – one word list, each word with the narrowest place it counts in (and so in
// every wider one):
//   - 'address': a query or fragment key of a web address. Widest: also the words that carry a one-time credential in a
//     web flow (OAuth `code`, `state`, `nonce`, a `sid`, a `sig`) – an address loses nothing by hiding one more value;
//   - 'web': a name others wrote – a header, a field of a page's JSON body, a pair of an .env or config file: also `key`,
//     `pass`, `auth`, `session`, `salt`, `dsn`, `webhook`, `pin` … (a COUNTRY_CODE pair stays a setting);
//   - 'app': a field name of the app's own data (the log) and a "name: value" in free text: only the words that name a
//     secret everywhere – the log keeps an error `code`, a `state`, a model `pin` or a `sessionId` readable.
// A name is split into words (camelCase, snake_case, kebab-case, dots); a word, or two neighbours joined, is a word of
// the list or ends in one (accesstoken, clientsecret, setcookie, phpsessid). A form field's label is prose with its own
// rule beside this one (secret-places.ts isSecretLabel – the side tabs use it now too, as the agents' browser does).
// Owns: the word list, isSecretName and the masks built on it (maskUrl, maskLinksInText, hasSecretParam, maskFields, maskJsonText,
// SECRET_TEXT_KEY). Never: decides what is shown at all – allow lists (devtools SAFE_HEADERS) and shape checks
// (credential-shaped values, key patterns – token-patterns.ts) stay with their owners.

export type SecretPlace = 'address' | 'web' | 'app';

const RANK: Record<SecretPlace, number> = { app: 0, web: 1, address: 2 };
/** Each word with the narrowest place it counts in (it counts in every wider one too). */
const WORD_PLACE = new Map<string, SecretPlace>([
  ...['token', 'tokens', 'secret', 'secrets', 'password', 'passwords', 'passwd', 'passwort', 'kennwort', 'passphrase', 'passcode', 'pwd', 'apikey',
    'accesskey', 'privatekey', 'authorization', 'cookie', 'cookies', 'credential', 'credentials', 'cipher', 'ciphertext', 'jwt', 'bearer', 'otp'].map((word) => [word, 'app'] as const),
  ...['key', 'pass', 'auth', 'session', 'sessionid', 'signature', 'salt', 'dsn', 'webhook', 'pat', 'private', 'cert', 'refresh', 'csrf', 'xsrf',
    'pin', 'cvc', 'cvv'].map((word) => [word, 'web'] as const),
  ...['code', 'state', 'nonce', 'sid', 'sig'].map((word) => [word, 'address'] as const),
]);
/** A longer word that ends in one of these counts like it (accesstoken, clientsecret, setcookie, xapikey, phpsessid, authcode). */
const ENDINGS = ['token', 'secret', 'password', 'passwd', 'pwd', 'apikey', 'cookie', 'credential', 'sessionid', 'key', 'auth', 'signature', 'code', 'state', 'nonce', 'sid'];
const counts = (word: string, place: SecretPlace): boolean => {
  const where = WORD_PLACE.get(word);
  return where !== undefined && RANK[where] <= RANK[place];
};

/** The name's words, lower case: "apiKey" → api key, "X-CSRF-Token" → x csrf token, "client_secret" → client secret. */
function wordsOf(name: string): string[] {
  return name.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

const matches = (word: string, place: SecretPlace): boolean =>
  counts(word, place) || ENDINGS.some((end) => word.length > end.length && word.endsWith(end) && counts(end, place));

/** Whether a value under this name is a secret where it stands (see the header for the three places). */
export function isSecretName(name: string, place: SecretPlace): boolean {
  const words = wordsOf(name);
  return words.some((word, index) => matches(word, place) || (index > 0 && matches(`${words[index - 1]}${word}`, place)));
}

/** The WHATWG URL parts used here (shared has no DOM or Node types; every layer's runtime has the global). */
interface UrlParts {
  username: string; password: string; hash: string; readonly href: string;
  readonly searchParams: { keys(): Iterable<string>; set(name: string, value: string): void };
}
declare const URL: new (input: string) => UrlParts;

const HIDDEN = 'hidden';

/** Whether a fragment like "#access_token=…&state=…" holds a secret parameter. */
function secretFragment(hash: string): boolean {
  if (!/[=&]/.test(hash)) return false;
  return hash.replace(/^#/, '').split(/[&;]/).some((part) => isSecretName(part.split('=')[0] ?? '', 'address'));
}

/**
 * The address without user info and with the value of every secret query parameter replaced by "hidden"; a fragment
 * with a secret parameter becomes "#hidden". An address that is no URL comes back as it is (callers cut it).
 */
export function maskUrl(raw: string): string {
  let url: UrlParts;
  try { url = new URL(raw); } catch { return raw; }
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) if (isSecretName(key, 'address')) url.searchParams.set(key, HIDDEN);
  if (url.hash && secretFragment(url.hash)) url.hash = HIDDEN;
  return url.href;
}

/**
 * Sign-in link forms (Journal-Anmeldelink, 03.12.2026): a path segment that names a one-time link – "magic-link", "verify",
 * "reset-password" … (case, dashes and underscores ignored). What follows such a segment in the path (16+ characters of a token) or
 * stands in an opaque fragment after it ("/magic-link#opaque") is the credential. Judged by form, never by entropy.
 */
const LINK_SEGMENTS = new Set(['magic', 'magiclink', 'magiclogin', 'loginlink', 'signinlink', 'passwordless', 'onetime', 'otp', 'verify', 'verifyemail',
  'confirm', 'confirmemail', 'activate', 'activation', 'invite', 'accept', 'resetpassword', 'passwordreset', 'recover', 'login', 'signin', 'token', 'auth', 'sso']);
const linkSegment = (segment: string): boolean => LINK_SEGMENTS.has(segment.toLowerCase().replace(/[^a-z0-9]/g, ''));
/**
 * The explicit one-time-link shape ("/magic-link/<x>", "/magic-link#<x>", "/login-link", "/passwordless" …): a segment that can
 * only mean a link made for one sign-in, so whatever opaque text follows it is the credential, however short (no length gate – a
 * short code is as good as a long token). Words that also name ordinary pages ("login", "verify", "auth", "invite" …) stay under
 * the 16-character rule above, so "/login/help" and "/verify/email" read as written.
 */
const MAGIC_SEGMENTS = new Set(['magiclink', 'magiclogin', 'loginlink', 'signinlink', 'passwordless', 'onetime', 'onetimelink', 'onetimelogin']);
const magicSegment = (segment: string): boolean => MAGIC_SEGMENTS.has(segment.toLowerCase().replace(/[^a-z0-9]/g, ''));
const OPAQUE_SEGMENT = /^[A-Za-z0-9._~%-]+$/;
const TOKEN_CHARS = /^[A-Za-z0-9._~%-]{16,}$/;
/** Lowercase words joined by dots or dashes and nothing else ("calendar.events.readonly", "create-events"): a public name – a generated token has a digit or a capital in 16+ characters (12.12.2026: Google scope URLs). */
const PLAIN_WORDS = /^[a-z]{2,}(?:[._-][a-z]{2,})+$/;
const tokenSegment = (segment: string): boolean => TOKEN_CHARS.test(segment) && !PLAIN_WORDS.test(segment);
const LINK_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'`<>\\]+/gi;
const LINK_TAIL = /[.,;:!?)\]}]+$/;
const PARAM_SEPARATOR = /(&amp;|&)/;
const MARKED = /^(?:‹secret[^›]*›|secret:\/\/[A-Za-z0-9_-]+|%E2%80%B9secret[^›]*)$/i;

/** The parameter names of "a=1&b=2" (decoded, lower case). */
function paramNames(params: string): string[] {
  return params.split(PARAM_SEPARATOR).filter((_, index) => index % 2 === 0).map((part) => {
    let name = part.includes('=') ? part.slice(0, part.indexOf('=')) : '';
    try { name = decodeURIComponent(name); } catch { /* the raw name is judged */ }
    return name.toLowerCase();
  }).filter(Boolean);
}

/**
 * Inside an ```app fence (03.12.2026): a parameter name that is a sign-in credential by itself – token, password, otp, jwt,
 * bearer, cookie, secret and the like (the 'app' words) – except for the two generic app key spellings: a map's or a script's public `key=` / `apikey=`
 * is the app's own address and runs as written. `code`, `state`, `nonce`, `sig` and `sid` count only on a sign-in route or an
 * OAuth callback ("code" with "state"), where the whole address is read as a sign-in link.
 */
function isSignInParam(name: string): boolean {
  const normalized = wordsOf(name).join('');
  return normalized !== 'key' && normalized !== 'apikey' && isSecretName(name, 'app');
}

/** `params` ("a=1&b=2") with the value of every name `hide` accepts replaced; the text between stays as it was. */
function maskParams(params: string, hide: (name: string) => boolean = (name) => isSecretName(name, 'address')): string {
  return params.split(PARAM_SEPARATOR).map((part, index) => {
    if (index % 2 === 1) return part; // a separator
    const eq = part.indexOf('=');
    if (eq <= 0) return part;
    let name = part.slice(0, eq);
    try { name = decodeURIComponent(name); } catch { /* the raw name is judged */ }
    if (MARKED.test(part.slice(eq + 1))) return part; // already a mark ("‹secret:google-api-key›", "secret://sec_1"): nothing of a value is left to hide
    return hide(name) ? `${part.slice(0, eq)}=${HIDDEN}` : part;
  }).join('');
}

/** One address of a text, as written: only what is a credential changes, every other byte stays. `narrow`: inside an app fence (see isSignInParam). */
function maskLink(link: string, narrow = false): string {
  const hashAt = link.indexOf('#');
  const fragment = hashAt >= 0 ? link.slice(hashAt + 1) : undefined;
  const head = hashAt >= 0 ? link.slice(0, hashAt) : link;
  const queryAt = head.indexOf('?');
  const query = queryAt >= 0 ? head.slice(queryAt + 1) : undefined;
  const base = queryAt >= 0 ? head.slice(0, queryAt) : head;

  const scheme = base.indexOf('://') + 3;
  const pathAt = base.indexOf('/', scheme);
  let authority = pathAt >= 0 ? base.slice(scheme, pathAt) : base.slice(scheme);
  const user = authority.lastIndexOf('@');
  if (user > 0 && authority.slice(0, user).includes(':')) authority = `${HIDDEN}@${authority.slice(user + 1)}`; // a password in the address
  const segments = pathAt >= 0 ? base.slice(pathAt).split('/') : [];
  const { named, magic } = maskSegments(segments);
  // In a narrow reading only a sign-in route or an OAuth callback hides every secret name; any other address hides the explicit credentials only.
  let hide: ((name: string) => boolean) | undefined;
  if (narrow) {
    const mark = fragment?.indexOf('?') ?? -1;
    const route = fragment?.startsWith('/') ? (mark >= 0 ? fragment.slice(0, mark) : fragment) : '';
    const names = [...(query !== undefined ? paramNames(query) : []), ...(fragment === undefined ? [] : mark >= 0 ? paramNames(fragment.slice(mark + 1)) : /[=&]/.test(fragment) ? paramNames(fragment) : [])];
    const signIn = named || route.split('/').some((segment, index) => index > 0 && linkSegment(segment)) || (names.includes('code') && names.includes('state'));
    if (!signIn) hide = isSignInParam;
  }

  let out = `${base.slice(0, scheme)}${authority}${segments.join('/')}`;
  if (query !== undefined) out += `?${maskParams(query, hide)}`;
  if (fragment !== undefined) {
    const mark = fragment.indexOf('?');
    if (mark >= 0) out += `#${maskRoute(fragment.slice(0, mark))}?${maskParams(fragment.slice(mark + 1), hide)}`; // "#/login?token=…", "#/magic-link/<token>?lang=de" (a page route)
    else if (/[=&]/.test(fragment)) out += `#${maskParams(fragment, hide)}`; // "#access_token=…"
    else if (fragment.startsWith('/')) out += `#${maskRoute(fragment)}`; // "#/magic-link/<token>" – a hash route is a path too
    else out += named && (magic ? OPAQUE_SEGMENT.test(fragment) : tokenSegment(fragment)) && fragment !== HIDDEN ? `#${HIDDEN}` : `#${fragment}`; // "/magic-link#opaque" (an anchor like "#top" stays)
  }
  return out;
}

/**
 * The path segments (`segments[0]` is the empty part before the first "/") with the credential behind every sign-in segment hidden
 * in place; returns whether a sign-in segment stood there and whether one of the explicit one-time kind did.
 */
function maskSegments(segments: string[]): { named: boolean; magic: boolean } {
  let named = false;
  let magic = false;
  for (let i = 1; i < segments.length; i++) {
    if (linkSegment(segments[i])) {
      named = true;
      const exact = magicSegment(segments[i]);
      magic ||= exact;
      const next = segments[i + 1];
      if (next !== undefined && !linkSegment(next) && (exact ? OPAQUE_SEGMENT.test(next) : tokenSegment(next))) segments[i + 1] = HIDDEN;
    }
  }
  return { named, magic };
}

/** A hash route ("/magic-link/<token>") read as the path it is; a fragment that is no route stays as it is. */
function maskRoute(route: string): string {
  if (!route.startsWith('/')) return route;
  const segments = route.split('/');
  maskSegments(segments);
  return segments.join('/');
}

/**
 * `text` with the credentials of every web address in it hidden – presentation only (a result, a preview, the journal; the call's
 * own address is never touched): the value of a secret query or fragment parameter, a password in the address, the token after or
 * behind a sign-in path ("/magic-link/<token>", "/verify#<opaque>"). Every other address stays as it was, byte for byte; idempotent.
 */
export function maskLinksInText(text: string, options: { narrow?: boolean } = {}): string {
  if (!text || !text.includes('://')) return text;
  return text.replace(LINK_IN_TEXT, (found) => {
    const tail = LINK_TAIL.exec(found)?.[0] ?? '';
    const link = tail ? found.slice(0, -tail.length) : found;
    try { return maskLink(link, options.narrow) + tail; } catch { return found; }
  });
}

/**
 * The same for the code of an ```app fence (03.12.2026): the app's own addresses run as written – a script's `key=`, a control
 * address, any ordinary query – while an explicit sign-in credential is hidden even there: the token after a sign-in path or in a
 * hash route, a password in the address, a parameter named token/password/otp/…, and every secret name of a sign-in route or an
 * OAuth callback. No broad exemption: only the generic app key names and ordinary parameters stay.
 */
export const maskAppLinksInText = (text: string): string => maskLinksInText(text, { narrow: true });

/** Whether the query (`?a=1&b=2`) or fragment of an address holds a secret parameter (a kept address drops both then). */
export function hasSecretParam(search: string, hash = ''): boolean {
  const query = search.replace(/^\?/, '');
  return (query !== '' && query.split(/[&;]/).some((part) => part.includes('=') && isSecretName(part.split('=')[0], 'address'))) || secretFragment(hash);
}

/** `fields` (headers, a record of values) with the value of every secret name replaced by `mark` (one level). */
export function maskFields(fields: Readonly<Record<string, unknown>>, place: SecretPlace, mark = '[hidden]'): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, isSecretName(name, place) ? mark : value]));
}

/** A JSON text (a page's request or response body) with the string value of every secret field hidden. */
export function maskJsonText(body: string): string {
  return body.replace(/"([\w.-]{1,80})"(\s*:\s*)"(?:[^"\\]|\\.)*"/g, (all, name: string, colon: string) => (isSecretName(name, 'web') ? `"${name}"${colon}"[hidden]"` : all));
}

/**
 * The source of a regular expression for the name in "<name>: value" / "<name>=value" in free text: the 'app' words
 * (prose keeps an exit code or a state) without their plurals ("tokens: 1200" is a count), longest first, "api_key" /
 * "api-key" written either way.
 */
export const SECRET_TEXT_KEY = `[\\w-]*(?:${[...WORD_PLACE].filter(([word, place]) => place === 'app' && !(word.endsWith('s') && WORD_PLACE.has(word.slice(0, -1))))
  .map(([word]) => word).sort((a, b) => b.length - a.length).map((word) => word.replace(/^(api|access|private)(key)$/, '$1[_-]?$2')).join('|')})`;
