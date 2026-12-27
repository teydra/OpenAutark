// The phone/browser's device token for lib/rpc.ts's Hello (split out of rpc.ts): `#token=` in the URL wins (then it is
// stored in localStorage 'wf.token' and removed from the address), else the stored one.
// Owns: reading and keeping the token. Never: shows it or sends it anywhere but the Hello.

const TOKEN_KEY = 'wf.token';

function tokenInAddress(): string | undefined {
  const match = /(?:^#|&)token=([^&]+)/.exec(location.hash);
  return match ? decodeURIComponent(match[1]) : undefined;
}

function storedToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}

/** The token this page will use, left where it is (pwa/pairing.ts tells by its fingerprint whether it is a new one). */
export const peekToken = (): string => tokenInAddress() ?? storedToken();

/** Reads the device token: `#token=` in the URL wins (then stored and removed), else storage. */
export function readToken(): string {
  const token = tokenInAddress();
  if (token === undefined) return storedToken();
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage may be blocked */ }
  history.replaceState(history.state, '', location.pathname + location.search); // Keep the router's mark for Back.
  return token;
}
