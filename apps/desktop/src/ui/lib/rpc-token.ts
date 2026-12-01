// The phone/browser's device token for lib/rpc.ts's Hello (split out of rpc.ts): `#token=` in the URL wins (then it is
// stored in localStorage 'wf.token' and removed from the address), else the stored one.
// Owns: reading and keeping the token. Never: shows it or sends it anywhere but the Hello.

import { storePairedToken } from '../pwa/wipe-marker.ts';
import { tokenMark } from './refusal.ts';

const TOKEN_KEY = 'wf.token';
let used = '';

/** The fingerprint of the token the latest Hello carried – not of what another tab stored since; '' without one. */
export function connectionMark(): string {
  return used ? tokenMark(used) : '';
}

/** Reads the device token for a Hello: `#token=` in the URL wins (then stored and removed), else storage. */
export function readToken(): string {
  used = currentToken();
  return used;
}

function currentToken(): string {
  const match = /(?:^#|&)token=([^&]+)/.exec(location.hash);
  if (match) {
    const token = decodeURIComponent(match[1]);
    try { storePairedToken(localStorage, token); } catch { /* storage may be blocked */ }
    history.replaceState(null, '', location.pathname + location.search);
    return token;
  }
  try { return localStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}
