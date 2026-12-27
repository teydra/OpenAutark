# Autark meeting server

A small, self-hostable meeting point for Autark PCs in different networks (other homes, mobile
hotspots, CGNAT): they find each other here by Remote ID and then talk directly. Autark connects to
the hosted meeting server `wss://telecoding-relay.onrender.com/autark` by default; a server run with
this folder or the bundled `app/meet.mjs` replaces it once its `wss://` address is set in
`devices.relay` of settings.json (the AI sets it on request). `npm run check` here uses the
TypeScript of `apps/desktop`, so run `npm ci` there first.

What it does:

- **Devices meet and talk directly.** Each PC registers under its device key (it signs a fresh
  challenge), lists the PCs it has pinned and its peer listener port. The server builds each PC's
  public address from the source it sees and that port, and shares it only between two PCs that
  pinned each other. The PCs then dial each other directly (a fixed IP or a forwarded port answers).
- **Tunnel only as the last fallback.** When no direct path answers, a tunnel forwards opaque
  frames: the PCs run their usual pinned-key handshake and AES-256-GCM peer channel through it,
  the handshake frames are sealed to the other PC's signed per-session key, and the opener signs its
  tunnel key. The server cannot read or alter the traffic, stand in for a PC, or add one.
- **Connect by Remote ID.** A PC that accepts connection requests can be found by its 9-digit
  Remote ID (never by name). The request messages are sealed end to end; the person on the target
  PC still types the code the other device shows and accepts. Rate-limited per key and per client address.
- **The tunnel has a daily budget, and past it a slow lane.** Tunnel bytes count per device key, per client source and in
  total per UTC day (`RELAY_TUNNEL_BYTES_PER_DAY`, default 256 MiB; `RELAY_TUNNEL_BYTES_PER_DAY_TOTAL`, default 10 GiB).
  Nobody who needs the tunnel is cut off by the budget of a device or a source: past it the sender's tunnels stay open and
  new ones open as before, but what it sends goes through the slow lane (`src/slow-lane.ts`) until the next UTC day.
  - *One rate for all of them.* The devices in the slow lane together get `RELAY_SLOW_BYTES_PER_SECOND_TOTAL` (24,000 bytes
    a second), in even parts, and one of them at most `RELAY_SLOW_BYTES_PER_SECOND` (16,000). A device past its own budget has
    a place of its own; those that are there only for their address share one.
  - *Messages go first.* Frames up to 8 KiB (a chat message, an answer) do not wait behind a big file that the same device
    sends through another tunnel, the tunnels of a device take turns, and a device that was quiet has
    `RELAY_SLOW_BURST_BYTES` (512 KiB) saved up. Within one tunnel the order never changes.
  - *Little is kept here.* What waits for its turn takes at most `RELAY_SLOW_HELD_BYTES` (64 MiB) of this server's memory for
    all devices together. One of them may fill a quarter of what is still free (12.8 MiB alone, 8 MiB each when four push) and
    always 128 KiB; above that the server reads no more from it and tells it once a second that it is still there.
  - *The sum.* 24,000 bytes a second are 2.07 GB a day, under a fifth of the total: however many devices are in the slow
    lane, four fifths stay with the others. The bytes of the lane count in the total like all others.

  Past the total the sender's tunnels close with code `quota`; until the next UTC day a new tunnel
  opens only as a signalling tunnel (64 KiB, one per minute per device key and per source; `opened` says
  `held: "quota"`), enough for the devices to agree on a direct WebRTC path, never to carry their data. This is the ceiling
  of the bill: a host that charges for outgoing traffic counts each tunnel byte once, so 10 GiB a day are 322 GB in 30 days
  (at 0.15 dollars per GB, Render's price in December 2026, about 48 dollars).
  `RELAY_TUNNELS=off` is the emergency stop: only signalling tunnels (`held: "off"`); meeting, presence,
  Connect and direct links go on. `GET /healthz` shows `tunnelBytesToday` and `tunnelsOn`, and of the slow lane
  `slowTunnels` (open tunnels with an end past its budget), `slowBytesToday`, `slowHeldBytes` (what waits in memory now) and
  `budgetsReachedToday` (budgets of devices and of addresses that were used up).
- **A way for sound and video that find no direct path.** A call is a direct WebRTC connection between its people; some
  networks (many mobile ones, strict firewalls) let none through. For those this server hands out a login for a media
  relay (TURN) that you name. It works for four hours and goes to a device of a company, or to the host of a meeting
  while a guest is connected to it; the host passes it on to the people it lets in. Sound and video stay encrypted
  between them and never pass this server. Name either a hosted relay (Cloudflare Realtime TURN: `TURN_KEY_ID` and
  `TURN_KEY_API_TOKEN`) or a relay of your own (coturn with `use-auth-secret`: `TURN_URLS`, comma-separated, such as
  `turn:turn.example.org:3478?transport=udp`, and `TURN_SECRET`). With neither, a call goes directly or not at all.
  The app takes Cloudflare's relay and one on this server's own host name. A relay of your own on another host has to be
  named on each PC too: its host in the STUN servers of the settings (`devices.stun`, such as `stun:turn.example.org:3478`).
  `RELAY_TURN_PER_DAY` and `RELAY_TURN_PER_DAY_TOTAL` bound the logins per UTC day, `RELAY_TURN=off` stops them;
  `GET /healthz` shows `turnToday` and `turnOn`. A hosted relay bills by traffic and has no ceiling of its own: set a
  billing alert there too. For coturn set `total-quota`, `max-bps` and `denied-peer-ip` for private ranges.
- **Remove is immediate.** When a PC removes another, it unpins it here: presence ends and open
  tunnels between them close. With protocol 2 a device names the fingerprints of removed devices of its company:
  those get no presence and are found under no ID.
- **Protocol 2: companies (identity-sync P5).** The challenge says `max: 2`; a device of a company registers with
  `v: 2` and its certificate (the company key's signature over its device and user number and key, `src/company.ts`),
  the users whose Personal IDs it answers for and the removed fingerprints. Every device of a company then sees the
  others online (with their key and certificate) without pins, and a device is found under its Company ID and those
  Personal IDs (each found entry carries its certificate and `as`, the user) – never under a Remote ID of its own. A
  client of protocol 1 is served exactly as before (pins, its Remote ID, chains) until the version floor removes it.
- **Numbers of people ("My ID").** A device can take a 9-digit number for its person and then answers for it, on a
  connection of its own (`numbers: 1` in the challenge; `src/numbers.ts`). The number follows from a root key of the
  person; the device proves with a chain of signatures that it belongs to that person, and whoever searches the number
  gets the same chains and checks them. A number from before never has the same digits. A new device asks one of the
  found devices to let it in (`src/asks.ts`): the server only passes the messages on, for five minutes at most, and a
  device holds two such requests at a time, from two addresses (scanned ones are not counted): with both taken the next one
  gets `full` and the device hears of it, with one free a second one from the same address gets `same_address`. **What is
  stored** is the number, the hash of the root key it belongs to, and whether it is set up – no device, no address, no name; the addresses that the limits count stay in
  memory. The store is a Firestore database (`src/number-store.ts`): put the service account's JSON file, as it is or in
  base64, into `RELAY_NUMBERS_ACCOUNT` and let nobody but that account read or write there. Without it, or when it does not
  answer, everything else goes on and only new numbers wait. `GET /healthz` shows `numbersOn`.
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

**Inside another server.** `createRelay({ noServer: true, ... })` listens nowhere; the host program
passes the WebSocket upgrades of one path to `relay.handleUpgrade(request, socket, head)`. The
TeleCoding relay does this for `/autark` (`wss://telecoding-relay.onrender.com/autark`), with a copy
of `src/relay.ts`, `src/protocol.ts`, `src/company.ts` (new with protocol 2), `src/turn.ts` (new with the media
relay), `src/numbers.ts`, `src/asks.ts` and `src/number-store.ts` (new with the numbers of people), `src/slow-lane.ts` (new
with the slow lane) and `src/limits.ts` in its
`apps/relay/src/autark/`. That server also has to hand `numbersFromEnv(process.env, log)` to `createRelay` as `numbers`, as `src/main.ts` does. Every change here goes into that copy too (the files as they are) and is deployed there; `test/*.test.ts` here are the tests of both.

**On one PC for tests.** `RELAY_PORT=8790 RELAY_HOST=127.0.0.1 node src/main.ts` and
`"relay": "ws://127.0.0.1:8790"` (the e2e `test/e2e/runtime-remote.test.mjs` in `apps/desktop` does this).

## Limits (environment, defaults)

| Variable | Default | Meaning |
|---|---|---|
| `RELAY_MAX_CONNECTIONS` | 1000 | connections in total |
| `RELAY_MAX_PER_IP` | 40 | connections per client address (IPv6: per /64); every company on every device holds one, and a home or an office shares one address |
| `RELAY_REGISTRATIONS_PER_MINUTE` | 30 | new registrations per client address |
| `RELAY_HELLO_TIMEOUT_MS` | 10000 | time to register after connecting |
| `RELAY_MAX_TUNNELS` | 32 | open tunnels per device |
| `RELAY_BYTES_PER_SECOND` | 524288 | tunnel bytes per device (burst 8 s); excess pauses the sender |
| `RELAY_TUNNEL_BYTES_PER_DAY` | 268435456 | tunnel bytes per device key and per client address, per UTC day; past it the slow lane |
| `RELAY_TUNNEL_BYTES_PER_DAY_TOTAL` | 10737418240 | tunnel bytes in total, per UTC day; past it only signalling tunnels |
| `RELAY_SLOW_BYTES_PER_SECOND` | 16000 | the slow lane: bytes a second for one device |
| `RELAY_SLOW_BYTES_PER_SECOND_TOTAL` | 24000 | the slow lane: bytes a second for all devices in it together (2.07 GB a day) |
| `RELAY_SLOW_BURST_BYTES` | 524288 | the slow lane: what a quiet device saves up |
| `RELAY_SLOW_HELD_BYTES` | 67108864 | the slow lane: what waits in memory, all devices together; excess pauses the sender |
| `RELAY_CONTROL_PER_SECOND` | 20 | control messages per device (burst 3 s) |
| `RELAY_TURN_PER_DAY` | 30 | media relay logins per device key and per client address, per UTC day |
| `RELAY_TURN_PER_DAY_TOTAL` | 200 | media relay logins in total, per UTC day |
| `RELAY_NUMBERS_PER_HOUR` | 5 | new numbers of people per client address (here and below IPv6: per /56) |
| `RELAY_NUMBERS_PER_DAY_TOTAL` | 2000 | new numbers in total, per UTC day |
| `RELAY_NUMBER_COMMANDS_PER_MINUTE` | 30 | "take it" and "I have it" per client address |
| `RELAY_MISSES_PER_HOUR` | 30 | searches for a number that nobody answers, per client address; after that it rests for an hour |
| `RELAY_MAX_NAMED` | 8 | devices named for one number |
| `RELAY_MAX_NAMED_PER_ADDRESS` | 4 | of those, behind one client address. Never below 4: the app takes an answer with fewer than 4 for complete |
| `RELAY_ASKS_PER_DEVICE` | 2 | requests to join that a device holds at a time |
| `RELAY_ASKS_PER_MINUTE` | 30 | requests to join per client address |
| `RELAY_ASK_MS` | 300000 | how long a request to join lasts |
