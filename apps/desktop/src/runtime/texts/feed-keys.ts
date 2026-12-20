// The public keys this app trusts for the text feed (texts/signature.ts), each as base64 of its SPKI DER – the line
// `node scripts/texts-feed.mjs keygen` prints beside the private key it writes (docs/TEXT-FEED.md has the steps).
// While the list is empty the feed is off: no look at GitHub, no copy from it is read, the app's own texts stand.
// Two keys at once let a key be replaced: ship the new one beside the old, sign with the new, drop the old one a release
// later. A key taken out takes everything it signed with it (texts/standard.ts held).
// Owns: that list, and the oldest feed this app takes. Never: a private key, or a key used in a test.

export const FEED_KEYS: readonly string[] = [
  // id f85014e9360990ff, 20.12.2026: its private half lies only in the secrets catalog of the maker's signing PC (docs/TEXT-FEED.md)
  'MCowBQYDK2VwAyEAuaqPGjA4PgJ4BJqMA9L6NP5eqkLv/d+RR+dobspA6kg=',
];

declare const __TEXTS_FEED_FLOOR__: number | undefined;

/** The newest serial published when this app was built (scripts/build.mjs --release; 0 in every other build): an older feed is refused. */
export const FEED_FLOOR: number = typeof __TEXTS_FEED_FLOOR__ === 'number' ? __TEXTS_FEED_FLOOR__ : 0;
