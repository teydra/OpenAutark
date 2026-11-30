// Google's sign-in constants (B-041 track G): where the consent, the token exchange and the revoke live. The token
// code itself (exchange, refresh, vault, in-memory access tokens) is the shared OAuth island, oauth-account.ts; the
// refresh token is saved from oauth2.googleapis.com. `ReconnectNeeded` is re-exported for the files that know it from here.
// Owns: Google's endpoints and hosts. Never: a token, or any token code.

export { ReconnectNeeded } from './oauth-account.ts';

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_TOKEN_HOST = 'oauth2.googleapis.com';
