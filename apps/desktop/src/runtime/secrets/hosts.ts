// Owns: host parsing, registrable domains and source matching for the secret catalog.
// These helpers describe provenance and never authorize use of a secret.

/** Second-level labels under which registrations sit one level deeper (example.co.uk). */
const SECOND_LEVEL: ReadonlySet<string> = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'or', 'ne', 'go', 'gv', 'mil']);
/** Shared hosting whose subdomains belong to different people: treated like public suffixes. */
const SHARED_SUFFIXES: readonly string[] = [
  'github.io', 'gitlab.io', 'bitbucket.io', 'herokuapp.com', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'netlify.app',
  'vercel.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'appspot.com', 'azurewebsites.net',
  'azurestaticapps.net', 'cloudfront.net', 's3.amazonaws.com', 'onrender.com', 'fly.dev', 'glitch.me', 'myshopify.com',
  'wixsite.com', 'webflow.io', 'surge.sh', 'readthedocs.io', 'ngrok.io', 'ngrok-free.app', 'replit.app', 'repl.co', 'duckdns.org',
];

/** The host name of a URL or host: lower-case, without port or trailing dot, www kept (undefined when none). */
function urlHost(value: string | undefined): string | undefined {
  const raw = value?.trim().toLowerCase();
  if (!raw || /\s/.test(raw)) return undefined;
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`).hostname.replace(/\.$/, '') || undefined; } catch { return undefined; }
}

const withoutWww = (host: string) => host.replace(/^www\d*\./, '');

/** The host of a URL or host name: lower-case, without port, trailing dot or leading www (undefined when none). */
export function hostOf(value: string | undefined): string | undefined {
  const full = urlHost(value);
  const host = full === undefined ? undefined : withoutWww(full);
  return host && (host.includes('.') || host.startsWith('[')) ? host : undefined;
}

/**
 * The registrable domain of a host ("accounts.example.co.uk" → "example.co.uk"): the last two
 * labels, three under a two-letter country code with a generic second level (co.uk, com.au …),
 * one label more than a shared hosting suffix ("alice.github.io" stays "alice.github.io").
 * IP addresses stay as they are. No public suffix list (nothing is downloaded): a rough rule
 * that errs towards the longer, narrower domain.
 */
export function registrableDomain(value: string | undefined): string | undefined {
  const host = hostOf(value);
  if (!host) return undefined;
  if (/^\d+(\.\d+){3}$/.test(host) || host.startsWith('[')) return host;
  const labels = host.split('.');
  const shared = SHARED_SUFFIXES.find((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  if (shared) return labels.slice(-(shared.split('.').length + 1)).join('.');
  if (labels.length <= 2) return host;
  const [second, top] = labels.slice(-2);
  return labels.slice(top.length === 2 && SECOND_LEVEL.has(second) ? -3 : -2).join('.');
}

/**
 * Catalog provenance, not a permission: exact web host first, then an entry saved under its site's
 * registrable domain (older browser.save_totp records use that form). Never match a sibling host.
 */
export function secretHostRank(host: string, source?: string): number {
  const saved = source ? secretWebHost(source) : undefined;
  if (!saved || host === saved) return saved ? 2 : 0;
  const labels = saved.split('.');
  const publicSuffix = SHARED_SUFFIXES.includes(saved) || (labels.length === 2 && labels[1].length === 2 && SECOND_LEVEL.has(labels[0]));
  return !publicSuffix && host.endsWith(`.${saved}`) && registrableDomain(host) === saved ? 1 : 0;
}

export function secretWebHost(value: string): string | undefined {
  const raw = value.trim();
  if (!raw || /[\s\\]/.test(raw)) return undefined;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined;
    return url.hostname.replace(/\.$/, '') || undefined;
  } catch { return undefined; }
}

/**
 * One domain rule as the person may type it: an optional "*." (subdomains only), then a host or
 * URL. `exact`: it named a www host ("www.bank.example" is that site, not every subdomain).
 */
function ruleOf(entry: string): { host: string; wildcard: boolean; exact: boolean } | undefined {
  const raw = entry.trim().toLowerCase();
  const wildcard = raw.startsWith('*.');
  const full = urlHost(wildcard ? raw.slice(2) : raw);
  if (!full) return undefined;
  const bare = withoutWww(full);
  const host = wildcard || !bare.includes('.') ? full : bare;
  return { host, wildcard, exact: host !== full };
}

/**
 * `example.com` matches example.com and *.example.com; `*.x.com` matches subdomains only;
 * `www.x.com` matches www.x.com and x.com. Both sides are read as hosts (see ruleOf), so rules
 * stored with a scheme, path or www work like the person meant them.
 */
export function domainAllowed(domain: string, allowed: string[]): boolean {
  const full = urlHost(domain);
  if (!full) return false;
  const bare = withoutWww(full);
  return allowed.some((entry) => {
    const rule = ruleOf(entry);
    if (!rule) return false;
    if (rule.wildcard) return full.endsWith(`.${rule.host}`);
    return bare === rule.host || full === rule.host || (!rule.exact && bare.endsWith(`.${rule.host}`));
  });
}
