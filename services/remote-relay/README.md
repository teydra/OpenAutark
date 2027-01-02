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
  reserve and confirm a number after verification of the device proof. **What is stored** is the number and the hash of the root key it belongs to (records from before January 2027 also say whether it was set up) – no device, no address, no name; the addresses that the limits count stay in
  memory. Beside the numbers the same database keeps how often the server was used (below). The store is a Firestore database (`src/number-store.ts`): put the service account's JSON file, as it is or in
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
- **A device that froze or fell asleep goes offline.** Some hosts' proxies answer WebSocket pings themselves
  (Render does), so a pong does not show that the device is there. Once a device has echoed a beat, only its own
  frames count: after four beats in a row without one (2 to 2.5 minutes) the server ends the connection and its
  peers get `presence` with `online: false`. `GET /healthz` counts these in `silentEnded`.

## Ringing a locked iPhone

iOS cuts an app's connections in the background; only a push from Apple wakes it, and Apple takes that
push only signed with the app maker's secret key, which no user's PC may hold. So this server passes the
ring on – and nothing but that a call is coming in.

- With a key set up the challenge carries `rings: 1`. A registered PC then sends
  `{t:"ring",ref,token,env}`: `token` is the iPhone's push token (lowercase hex), `env` is `sandbox`
  or `production`. The answer is `{t:"ring",ref,ok:true}` or `{t:"ring",ref,ok:false,code}` with code
  `off` (no key), `gone` (Apple says the token is dead; the PC forgets it), `busy` (a limit, ours or
  Apple's) or `failed`.
- The server then posts to `api.push.apple.com` or `api.sandbox.push.apple.com`, path
  `/3/device/<token>`: a VoIP push with the fixed topic `com.teydralab.autark.voip`, priority 10, no
  storing (`apns-expiration: 0`), a signed token of its own, and as body exactly `{"aps":{}}`.
- **What it sees:** the token, `env`, the time, and which registered PC asked (its key and address, as
  for everything else). **What it never gets:** who calls or why, names, chats, a company, a call id, how
  long it rings. The iPhone asks its own PCs directly for that. Apple sees the token, the topic, the time
  and this server.
- **What it keeps:** nothing on disk and no log of tokens. For the limit a keyed hash of the token stays
  in memory for a minute. A failed push is logged with Apple's status and one-word reason only.

Set up with all three (else it stays off and says so once in the log): `RELAY_APNS_KEY` (the `.p8` file
from Apple, as text or base64), `RELAY_APNS_KEY_ID` and `RELAY_APNS_TEAM_ID` (ten characters each).
`GET /healthz` then shows `ringsOn`. Inside another server pass `ringsFromEnv(process.env, log)`
(`src/apns.ts`) as `rings`.

## How often the server is still used

So that one can tell when it can be switched off, the server counts its own use (`src/counts.ts`): per UTC day, per app
version and kind, amounts only – no address, ID, meeting code, key or name.

| Kind | One is counted when |
|---|---|
| `link` | one device reaches another: an introduction is passed on |
| `typed-number` | a program searches by a nine-digit number |
| `guest` | a meeting page, or an app's meeting window, reaches its host |
| `courier` | a link where one end signs in as the courier that carries a removal does: a company certificate, no user named, not to be found, no linked device |
| `sign-in` | a connection registers. No use in itself: it shows which versions are still there, also those that reach each other by the address the server told them |

Not counted: answers, the search of a meeting page on its way to its host, and whatever is refused, such as an old app's tunnel, pairing or join request.

The version is the `app` of the `hello`, if it has the form `1.2.3` or `1.2.3-beta.4`. A hello without one counts as
`unknown` when it says `directOnly` (0.3.77-beta.6 and later), else as `before-0.3.77-beta.6`. The PC app, its wake
helper, the Android app and the meeting page send `app` from 0.3.77-beta.7 on. Past 32 versions on one day the rest is
`other`, so check that one too.

**Where.** With numbers on, the same database keeps one document per day, `counts/YYYY-MM-DD`, with a field per version
and kind (`0.3.80 link`). `minutes` is how long the counter ran that day (about 1440 for a whole day, more when two
servers ran at once) and `starts` how often it was started: a day that is missing or short on minutes is a gap, not a
day without use. A free host that sleeps without traffic leaves minutes out too. A restart loses at most what was not
yet saved, about a minute of uses and five of `minutes`. Read it in the database's console; nothing of it is served.
The log also says `uses today` (hourly when something changed, at the end of a day and on stopping), which without a
database is all there is.

"No version with the new way has used the server for 14 days" is then: 14 documents in a row, each with about 1440
`minutes` and none with a field of such a version. Read `unknown` and `other` with it, as either can hide one. The
fields of older versions say how many uses still come from them.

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
turns numbers on, `ringsFromEnv(process.env, log)` as `rings` the iPhone ring. Updating this folder alone does not change a running host.

**Old apps.** Apps before 0.3.77-beta.6 reach each other through a tunnel, which this server does not
have. They can still register and search, but an introduction to or from one is answered
`update_required` and every old way to send data `direct_only`; a binary frame closes the connection
(1003). The TeleCoding `/autark` copy (`apps/relay/src/autark/`) runs `createRelay` too: copy all of
`src/` but `main.ts` there.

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
| `RELAY_RINGS_PER_MINUTE` | 30 | iPhone rings per device key and per client address |
| `RELAY_RINGS_PER_TOKEN_PER_MINUTE` | 10 | rings one iPhone may get, whoever asks |
| `RELAY_RINGS_GONE_PER_MINUTE` | 5 | rings with a token Apple calls dead, per device key and per client address; then `busy` |
