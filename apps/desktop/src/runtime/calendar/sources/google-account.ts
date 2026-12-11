// The one Google account a connection belongs to (task 24.4.85): its stable account id, the `sub` of the ID token the consent's
// token call returns for the `openid` scope. An address is no identity (it changes, and a reconnect may be another account);
// `sub` never does. The token came straight from Google's token endpoint over TLS in the answer to the code exchange, so it
// is read, not signature-checked (OpenID Connect Core §3.1.3.7); issuer and audience are still checked.
// Owns: reading `sub` out of that token. Never: a token or the id in a log, an error text or a prompt.

const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

/** The account id an ID token names for our client (undefined: no ID token, not Google's, not for this client, or malformed). */
export function accountOfIdToken(idToken: string | undefined, clientId: string): string | undefined {
  const part = idToken?.split('.');
  if (!part || part.length !== 3) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(part[1], 'base64url').toString('utf8')) as { iss?: unknown; aud?: unknown; sub?: unknown };
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (typeof claims.iss !== 'string' || !ISSUERS.has(claims.iss) || !audience.includes(clientId)) return undefined;
    return typeof claims.sub === 'string' && /^[\w.-]{1,255}$/.test(claims.sub) ? claims.sub : undefined;
  } catch { return undefined; }
}
