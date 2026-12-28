# Autark meeting server

A small, self-hostable meeting point for Autark PCs in different networks (other homes, mobile
hotspots, CGNAT): they find each other here by Remote ID and then talk directly. Autark connects to
the hosted meeting server `wss://telecoding-relay.onrender.com/autark` by default; a server run with
this folder or the bundled `app/meet.mjs` replaces it once its `wss://` address is set in
`devices.relay` of settings.json (the AI sets it on request). `npm run check` here uses the
TypeScript of `apps/desktop`, so run `npm ci` there first.

## Direct-only protocol

The server reserves numbers and introduces devices. It **never** connects two data streams.
There is no TURN issuer, tunnel, byte budget, slow lane or encrypted forwarding fallback.
Old environment switches cannot enable one. If direct connectivity fails, clients must show
that and stop trying to route through this server.

- A device signs the fresh registration challenge and its per-session box key. Protocols 1
  and 2 retain pin and company presence, observed listener addresses, ID search and proofs.
  The server sends `ready` with `directOnly: true`. Registration does not grant peer trust.
- A registered client sends `{t:"intro",ref,to,op:"offer",sdp}`. The server requires mutual
  pins or verified company visibility, or a target named by a successful `find` on this same
  socket within 60 seconds. A search grant is single-use, bound to that listing, not transferable
  on reconnect. Even QR onboarding has no hidden-device or rate-limit bypass.
- Target receives `{t:"intro",ref,from,pub,src,op:"offer",sdp}`. It replies once using this
  **server** ref: `{t:"intro",ref,op:"answer",sdp}` or `{t:"intro",ref,op:"no"}`.
  Caller receives `{t:"intro",ref,from,pub,op,sdp?}` with the original ref. Ref is an integer
  from 0 to 2147483647. `pub` is the sender's registered Ed25519 key (raw 32 bytes, base64url);
  `from` and `to` are lowercase hex SHA-256 fingerprints of these keys. `src` is a per-process
  16-hex HMAC tag for endpoint rate limiting, not a persistent identity.
- Client text frames up to 16 KiB, except `hello` and `update` (25 KiB to fit all 256
  removed fingerprints, 64 pins, 256 users and the signed registration). Complete SDP up to 14 KiB. Only one WebRTC data channel section
  (mid 0, UDP, SHA-256 DTLS fingerprint, SCTP port 5000) and 1–32 numeric host or srflx
  candidates. The service reads and reconstructs the setup fields; these include IP addresses,
  ports and ICE credentials. It does not forward arbitrary SDP, trickled candidates, media
  or application messages. Never send secrets in signalling. Authenticate the expected key
  on the **direct** channel before sending application data. Pairing and digit checks, including
  concurrency and attempt limits for the lifetime of the direct session, belong on the devices.
- `open`, `close`, `turn`, `pair`, `pairReply`, `ask`, `say` and `end` return
  `{t:"error",code:"direct_only",ref?}` (terminal, not a reconnect hint). Binary closes with
  1003; an oversized frame closes with 1009. Health reports `directOnly`, connections, devices,
  in-flight introductions and whether numbers are enabled.
- **My ID.** The challenge advertises `numbers: 1` with a configured store. `take` and `have`
  reserve and confirm a number after verification of the device proof. **What is stored** is the number, the hash of the root key it belongs to, and whether it is set up – no device, no address, no name; the addresses that the limits count stay in
  memory. The store is a Firestore database (`src/number-store.ts`): put the service account's JSON file, as it is or in
  base64, into `RELAY_NUMBERS_ACCOUNT` and let nobody but that account read or write there. Without it, or when it does not
  answer, everything else goes on and only new numbers wait. `GET /healthz` shows `numbersOn`.
- **New Company IDs.** With `challenge.companyNumbers: 1` the same store and limits also serve
  nine-digit company numbers (Luhn check digit shifted by 2, see `src/numbers.ts`). Send
  `{t:"company",op:"take",ref,claim:{company,number,sig}}` signed by the company. This only
  reserves the number. On each connection with a matching company certificate, start hidden
  and send `{t:"company",op:"have",ref,claim:{company,number}}`. Both reply `{t:"number",ref,yes}`.
  Only after a positive have, enable discovery with the usual findable update. This replaces
  that socket's legacy Company ID; do not opt existing companies in. Search with
  `{t:"find",kind:"company",id,ref}`; replies include `kind:"company"` and at most four certified
  devices. Recheck the code, company and device proofs before direct pairing.
- **A beat keeps a free host awake.** With every keepalive ping (`RELAY_PING_INTERVAL_MS`, 30 s) a registered
  device also gets the text frame `{"t":"beat"}` and echoes it as is – inbound data every 30 s, for a host that
  sleeps after minutes without inbound traffic (Render Free: 15 min; WebSocket pongs may not count there). It is
  additive: an app from before ignores the beat and stays connected by its pongs, and a client never sends it unasked.
  The desktop app ends a meeting-server connection that brought no frame and no ping for 60 s.

## Run it

Node.js 22.18 or newer runs the TypeScript sources directly.

```sh
npm ci --omit=dev
RELAY_PORT=8787 RELAY_TRUST_PROXY=1 npm start   # behind a local TLS proxy; listens on 127.0.0.1
```

Put it behind a TLS reverse proxy (Caddy, nginx) and give the PCs the `wss://` address, for example
`wss://meet.example.org`. With a proxy set `RELAY_TRUST_PROXY=1` so addresses and limits use
`X-Forwarded-For` (keep the raw port on loopback). Plain `ws://` is accepted by the app only for
this PC or a private network. `GET /healthz` returns counts only. Tests: `npm test`.

**From the installed app.** The desktop build bundles this server into one file, `app/meet.mjs`
(`node scripts/build.mjs --only meet` in `apps/desktop`; in an installed app under
`resources/app.asar.unpacked/app/meet.mjs`). On a PC with a public address it runs with the app's own
Node or an installed one, with the same environment as above:

```sh
RELAY_PORT=8787 RELAY_TRUST_PROXY=1 ELECTRON_RUN_AS_NODE=1 "<Autark program>" "<path>/meet.mjs"
RELAY_PORT=8787 RELAY_TRUST_PROXY=1 node "<path>/meet.mjs"
```

**As a container.** `docker build -t autark-meet services/remote-relay` (the `Dockerfile` here). It
listens on `$PORT` (default 8787) on every interface with `RELAY_TRUST_PROXY=1`, for hosts whose TLS
proxy is the only way in (Render, Fly, Railway); the start line warns about exactly that pairing. The
host's `wss://` address then goes into `devices.relay` on every PC. Health check: `/healthz`. Behind
Cloudflare (Render) also set `RELAY_IP_HEADER=cf-connecting-ip`: there `X-Forwarded-For` ends with a
Cloudflare address, not the PC's.

**Inside another server.** With `createRelay({ noServer: true, ... })`, pass WebSocket upgrades
to `relay.handleUpgrade(request, socket, head)`; `numbersFromEnv(process.env, log)` as `numbers`
turns numbers on. Updating this folder alone does not change a running host.

**While old apps are in use.** Apps before 0.3.77-beta.6 need the tunnels this server no longer has.
`createBoth` (`src/both.ts`, same options) serves both on one address: a hello with `directOnly` goes
to the server described here, every other to the one from before (`src/legacy/`, its limits in
`src/legacy/limits.ts`). A new and an old app do not see each other. The TeleCoding `/autark` copy
(`apps/relay/src/autark/`) runs this one: copy all of `src/` but `main.ts` there before apps that
need it go out. Once no old app is in use, delete `src/legacy/`, `test/legacy/` and `src/both.ts`.

## Limits (environment, defaults)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_MAX_CONNECTIONS` | 1000 | connections in total |
| `RELAY_MAX_PER_IP` | 40 | connections per client address (IPv6: per /64); every company on every device holds one, and a home or an office shares one address |
| `RELAY_REGISTRATIONS_PER_MINUTE` | 30 | new registrations per client address |
| `RELAY_HELLO_TIMEOUT_MS` | 10000 | time to register after connecting |
| `RELAY_CONTROL_PER_SECOND` | 20 | control messages per device (burst 3 s) |
| `RELAY_NUMBERS_PER_HOUR` | 5 | new numbers of people per client address (here and below IPv6: per /56) |
| `RELAY_NUMBERS_PER_DAY_TOTAL` | 2000 | new numbers in total, per UTC day |
| `RELAY_NUMBER_COMMANDS_PER_MINUTE` | 30 | "take it" and "I have it" per client address |
| `RELAY_MISSES_PER_HOUR` | 30 | searches for a number that nobody answers, per client address; after that it rests for an hour |
| `RELAY_MAX_NAMED` | 8 | devices named for one number |
| `RELAY_MAX_NAMED_PER_ADDRESS` | 4 | of those, behind one client address. Never below 4: the app takes an answer with fewer than 4 for complete |
| `RELAY_MAX_PENDING_PAIRS` | 8 | outstanding introductions per connection in both directions together |
| `RELAY_PAIR_TIMEOUT_MS` | 75000 | maximum time to answer an introduction |
| `RELAY_PAIRS_PER_MINUTE` | 30 | offers per device key and per source |
| `RELAY_PAIRS_IN_PER_MINUTE` | 60 | offers per recipient key |
| `RELAY_FINDS_PER_MINUTE` | 10 | ID searches per minute |
| `RELAY_ASKS_PER_DEVICE` | 2 | pending My ID introductions per device (one per source); a full device receives `full` |
| `RELAY_ASKS_PER_MINUTE` | 30 | requests to join per client address |
