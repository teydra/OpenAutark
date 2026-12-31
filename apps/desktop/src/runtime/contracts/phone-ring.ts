// What ringing a locked iPhone adds to the runtime's services: the one way to the meeting server's Apple push
// (devices/connect.ts sets it to devices/rendezvous/relay-client.ts ring). Absent without a meeting server.
// Owns: these types. Never: behaviour.

/** Which of Apple's two push endpoints a token belongs to. */
export type RingEnv = 'sandbox' | 'production';

/** What became of a ring: 'off' the server sends none (not set up, older, or not connected), 'gone' the token is dead. */
export type RingOutcome = 'ok' | 'off' | 'gone' | 'busy' | 'failed';

declare module '../contracts.ts' {
  interface RuntimeServices { appleRing?: (token: string, env: RingEnv) => Promise<RingOutcome> }
}
