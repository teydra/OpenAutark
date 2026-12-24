# Identity, pairing, sync, IDs and the phone link – rebuild plan

**Status 02.12.2026: built.** P1–P9 are merged into round Schlank (P6 last, 26692fd6): numbers for users and devices
(P4), one pairing flow with the Company ID and My ID on a company key (P5), every unit by one version-vector sync – no
roster, no rhythm, no cursors (P6), one file engine (P7), a phone's link carries the one frame set – no streams, no
token (P8), the AI's device facts and communication only (P9); §5 notes each package as built. Not done: an employee's
PC joining the one company's lists (stamp ids stay off where such a link exists, §5 P6), the page reading only its units
(§5 P8), WebRTC on phones (answer 4), §4 steps 2–4 (not built by decision), and the native `apps/ios` app, which still
speaks streams (link protocol 2) and is not the iPhone path (answer 3). The rest of this file is the design as written.

Base of the design: this branch (00057fc8) plus ded9fcf8 on claude/schlank-20261126 (shared blocks
`againIn`/`tryWays`/`delivery()`, STATUS.md, chat store on the device). origin/main is ~130 commits ahead with the phone
apps' own interface (Android #41, iPhone #43, 0.3.22). Paths are under `apps/desktop/src/` unless they start with
`apps/` or `services/`. Line counts are physical lines.

Rules this plan follows: one source per thing; short numbers used as-is everywhere; islands with one door; one
fallback per island; waiting only through `againIn` / the wake queue; **no device is "the PC"** – wherever today's
code names one holder, home or sender, the design says "any device that can".

## 1. Today in brief

**Size.** `runtime/devices` 87 files / 13,916 lines (of them `sync/` 42 / 7,751, `rendezvous/` 10 / 2,120),
`runtime/remote` 10 / 2,191, `runtime/pwa` 10 / 1,154, `runtime/people` 22 / 2,872, `ui/hosted` 21 / 3,424, Android
Java 97 / 13,979 (`relay/` 26 / 3,784, `pair/` 7 / 973), meeting server `services/remote-relay/src` 4 / 890.

**Identity and pairing – nine front doors, five spreading machines.**
- Doors: (1) Connect by ID – Remote ID, Company ID or My ID (`remote/join.ts` 350, `requests.ts` 348, `sas.ts`,
  `find.ts`: LAN first, then the meeting server); (2) Connect by address IP:port (`devices/connect.ts` `wellKnownAt`,
  `http/peer.ts`); (3) "PCs on this network" list (`remote/nearby.ts`, `devices/discovery.ts`, UDP 47813); (4) phone by
  Remote ID / My ID / QR (`rendezvous/phone-pair.ts`, Android `pair/*`, `ui/hosted/pair.ts`); (5) browser pairing link
  `#pair=` + 6-digit code (`pwa/service.ts`, `pwa/pair-code.ts`, `ui/pwa/AccessRequest.tsx`); (6) person invite link
  (72 h) + 6-digit code → host to-do (`people/join.ts` 267, `remote/todo.ts`); (7) Team › Add person and "Invite a
  device" (`ui/team/PersonNew.tsx`, `PersonJoin.tsx`); (8) first-run card (`ui/onboarding/ConnectCard.tsx`);
  (9) the agents' `devices.connect` (`devices/connect-tool.ts`).
- Spreading machines: the roster between own PCs (`sync/roster.ts` 266), introductions over employee links
  (`sync/siblings.ts` 113), request mirror (`remote/mirror.ts` 209), admit through the company's PC
  (`devices/company-admit.ts` 86), company facts + chain hand-over (`devices/company-facts.ts` 201), and the ID trees
  with signature chains, rank and merge rules (`remote/code.ts` 246).
- Trust is per pair: each PC pins the other's key; the meeting server shares presence only between two PCs that pinned
  each other (`services/remote-relay/src/relay.ts:133`). Three link kinds – ceo / employee / employer – decided twice
  (`sync/home.ts:31-35` `linkOf`, `mesh.ts:61-63` `kindOf`).

**IDs – many shapes, no numbers.** One generator `newId(prefix)` (`shared/ids.ts:68`) with two shapes (`ch_7f3kq9xm`,
`msg_01jab3k9z7mx2c4q`); devices `dev_…` random, the Android app makes its own (`RemotePair.java:63-65`); a 9-digit
Remote ID per device key (`remote/id.ts:16-20`), plus Company ID and My ID (`remote/code.ts`), plus the wake helper's own
key ID; fixed ids `human`, `owner`, `system`; files by sha256; context items `m1`/`t17` per agent and chat. Devices live
in four places (the `devices` table, `tokens` for a person's browser, `push_subscriptions`, `caps.adbPhones/appPhones`);
a person's phone row loses its `personId` on read (`devices/repo.ts:50-53`). The AI sees device id + name in
`devices.list` (`list-tool.ts:74-91`) and tools take `'this'`, an id or a name (`tools/placement.ts:40-59`). 231 of
1,935 source files and 198 test files reference `deviceId|device_id|personId`. No device can sit in the org tree
(`ui/team/org-state.ts:3`), though a person's manager may already be an agent (`shared/model/people.ts:61-62`).

**Sync – about twenty unit kinds, eight ways of tracking change.** Rows of 11 tables (`sync/tables.ts:391`, sha1 stamps,
last writer wins, `stamps.ts:38,104`), secrets, settings sections, data files (sha256 manifest), blobs, plan logins
(per-peer digests in memory), plan readings (newest `readAt`), side-pane tabs, roster (whole-unit sha1 per peer), live
work (counter + 5 s pulse), the agent record (`context_seq` cursor), busy/settled, takeover, browser sign-ins (per-sender
`at`, 3-way merge), the home project (index + `agreed`), plus `notify.relay` and `system.update`. Catch-up at link-up and
every 2 minutes (`sync/service.ts:58,119-129`); cursors restart from zero whenever either PC changes version
(`stamps.ts:83-98`). No version vector exists anywhere.
- **88 compatibility branches** for older peers (66 runtime – the owner's ~66 – and 22 UI; 49 of them sync, link or
  remote), oldest handled: "0.3.x without a roster" (`sync/notify.ts:8`, `roster.ts:93`).
- **Eight file-transfer engines**: `files.ts`+`file-io.ts`, `blobs.ts`, `share-project/tree/take`, `share-browser.ts`,
  `send-file`+`receive-file`+`landing`, `logins.ts`, `ledger-fetch`, `paths.ts`. The 1 MiB piece is defined three
  times, two manifests/scanners each cap at 200,000 files (`files.ts:45`, `share-tree.ts:26`), four temp-and-rename
  writers, two conflict rules.

**Phone link – the same stack four times.** PC/Node ~2,980 lines core (handshake, channel, seal, tunnel, SAS, code chain,
streams, WebRTC, direct path); Android ~4,750 (`relay/` + `pair/`); iPhone web app ~2,800 (`ui/hosted`); and a native
iPhone app `apps/ios` ~3,440 protocol lines that has never run on a real iPhone (`apps/ios/README.md:9-11`). No version
negotiation: every hello demands `v === 1` (`devices/handshake.ts:16,67`). What travels: HTTP bytes in `o/d/a/e`
streams to the PC's own loopback port (`rendezvous/phone.ts:8-9,164-193`; loopback counts as secure,
`http/ws.ts:205-208`), the UI's `/ws` RPC spoken over a stream, and phone use as a second `/ws` socket
(`apps/android/…/phoneuse/UseLink.java:214`). On this branch the Android WebView still loads the PC's UI through the
tunnel (`MainActivity.java:193`); on origin/main the APK and the iPhone app carry the UI (assets/ui + signed ui.json)
and only data paths go to a PC – but still as HTTP over streams.

## 2. The relay (meeting server) – answers from the code

**Do devices hold a permanent socket?** PC: yes – one outbound WebSocket whenever `devices.relay` is set (default
`wss://telecoding-relay.onrender.com/autark`), linked devices or not (`rendezvous/relay-client.ts:123-132`); while the app
is closed the wake helper keeps its own socket (`devices/sleeper.ts`). Android: one per company link while the process
lives; a foreground service (type remoteMessaging, `START_NOT_STICKY`, `KeepAlive.java:121,126`) keeps the process – no
FCM, WorkManager, alarms or battery exemption. iPhone web app: only while the page is visible (`ui/hosted/connection.ts:3`).

**Keepalive.** The server sends a WebSocket ping every 30 s and ends a socket that did not answer the previous one, so it
drops a dead device 30–60 s after the last answer and tells the other side "offline" (`limits.ts:58`,
`relay.ts:401-404,449-455`). PC: any frame re-arms a 90 s watchdog (`relay-client.ts:53,376-380`). Android: 65 s
watchdog, checked between loop pauses of ≤ 15 s, so 65–80 s (`RelayLink.java:32,91`).

**How a dead socket is noticed.** By that watchdog, or by a trigger: PC on resume, unlock or "network back" sends a ping
and ends the socket if no pong comes within 5 s (`relay-client.ts:154-164`, `connect-signals.ts:10`). Android on app
resume or a default-network change probes with 2 s (`NetworkWake.java`, `RelayLink.java:95-101`), and a page request
silent for 4 s triggers that probe (`StreamProxy.java:42,149`). iPhone: after > 15 s hidden it redials, else a 3 s probe.

**Reconnect schedule.** PC and iPhone since ded9fcf8: `againIn(n, PACE.link)` = 1, 2, 4, 8, 16, 30 s (PC ±20 %), reset
after a successful registration; "replaced" (another start of the same key) waits ≥ 16 s. Android: 0.5, 1, 2, 5, 10 s,
reset by each check. The PC mesh redials on the smaller device id with the same pace, then every 30 s
(`mesh-retry.ts`).

**Network changes.** PC: the runtime hears only the window's `online` event (`main/desktop.ts` → `ipc.ts:187`),
which fires only after a full offline. A Wi-Fi → LAN switch or a new address without an offline phase is not seen; the
watchdog finds it after up to 90 s. Android hears every default-network change; the iPhone page hears `online`.

**Phones in the background.** Android: the socket lives as long as the process; deep Doze cuts network outside
maintenance windows for apps without a battery exemption, and Doze with KeepAlive is untested on a device
(`apps/android/README.md:98,100`) – expect the socket to die during long screen-off spells and return on screen-on or the
next network callback. iPhone web app: the socket ends when the page hides; a web push from the PC shows a notice but
does not reopen it (`ui/pwa/sw-notify.ts:45,124-126`).

**The owner's scenario – A online, its relay socket stale for hours, B comes online.** Hours cannot happen while A's
app runs: A's watchdog ends a silent socket after 90 s at most and reconnects at once. During those ≤ 90 s the server
has already dropped A (≤ 60 s) or still lists A with its old address; B then dials that address and opens a tunnel into
A's dead socket – both fail and B's mesh waits its pace. The moment A registers again the server pushes presence to B
and B's online list to A (`relay.ts:198-200`), and the side with the smaller device id dials at once
(`rendezvous/service.ts:225-230`): linked about 1–3 s later. **Worst case today: ~90 s + a few seconds.** They do not
miss each other permanently, with three exceptions: (1) A's machine sleeps (timers stop; on resume the 5 s probe runs);
(2) the relay restarts or wakes from a cold start (~1 min on a sleeping free host) and the clients are deep in their
pace; (3) **a device paired while the other was off and no third device bridged them**: presence needs mutual pins, so
until the roster reaches the other device through some own PC, the relay never introduces them – a real "miss".

**Five seconds of bad network.** TCP holds the sockets: the relay socket survives (watchdog 90 s), the PC mesh survives
(cut only after 60 s of silence, `http/keepalive.ts:21-23`), the web page survives (60 s). Android is the exception: a
request silent for 4 s probes the relay socket with a 2 s limit, so a 5 s gap usually kills and rebuilds it (≈ 1–3 s),
pending page requests get a 503 and retry.

**What "the relay stores nothing" means exactly.** Nothing on disk, no database, no accounts, no logs of keys, addresses
or content (`relay.ts:20-22`). In memory, per open socket only: the device key and fingerprint, a per-session box key with
its signature, the client address and its /64 source, the peer port, up to 64 pinned fingerprints, whether it is
findable and which IDs it answers for (with chains), its open tunnels, sealed pairing messages for ≤ 75 s, rate-limit
buckets, daily tunnel byte counters per key and source (reset at UTC midnight), and one per-process HMAC secret for
source tags. A restart forgets everything; devices register again. Tunnels carry end-to-end encrypted bytes it cannot read.

**Hosting.** Mounted at `/autark` inside the TeleCoding relay process on Render behind Cloudflare
(`AUTARK_IP_HEADER=cf-connecting-ip`); a second copy of `relay.ts`/`protocol.ts`/`limits.ts` lives in the TeleCoding repo
and must follow every change (`services/remote-relay/README.md`). The `Dockerfile` (node:24-alpine) fits Render, Fly or
Railway. The plan tier is not in the repo; the code assumes a free host's cold start (`remote/find.ts:34-35` waits up to
45 s). Render Free spins a service down after 15 min without inbound traffic, needs about a minute to wake, "might
restart a Free web service at any time", and gives 750 instance hours per workspace and month. While any device is
connected, its pongs probably keep it awake (Render does not say whether control frames count); every restart drops all
sockets at once.

**The idea: a tiny encrypted presence row per device in Firebase.** Evaluated honestly:
- *Knowing the address does not let you connect.* The address the relay sees is a NAT's public mapping. Behind NAT or
  CGNAT (mobile networks, DS-Lite lines) nobody can dial in. Only a public IP, a forwarded port (`http/portmap.ts`), IPv6
  with an open firewall or the same LAN works – exactly the cases today's direct dial already tries. Getting through two
  NATs needs both sides to trade candidates live (WebRTC) – a live channel, i.e. the relay or a permanent Firebase
  listener, which is the same "hanging on" moved to Google.
- *Freshness.* A row cannot say its device went away; it needs heartbeats. The relay knows the moment a socket closes.
- *Budget.* Firestore Spark: 20,000 writes, 50,000 reads per day, 1 GiB. Writing only on address change (10–30 a day per
  device; phones change network often) carries ~700–2,000 devices; a 5-minute heartbeat (288 writes) only ~70. Realtime
  Database Spark allows 100 simultaneous connections – too few for listeners.
- *Cost in parts.* A second backend, Google sees every client address, more privacy text – and the relay stays anyway
  (tunnels, pairing, wake, WebRTC signalling).
- **Verdict: do not build it.** Improve the relay instead: (1) the PC compares its interface addresses on the existing
  15 s keepalive tick and nudges the relay and the mesh on a change (≤ 20 s instead of ≤ 90 s); (2) the server sends a
  small text beat every 30 s that clients echo – inbound data for hosts that sleep – and the PC watchdog drops to 60 s;
  (3) presence by company instead of mutual pins (§3.3) – removes the "miss" case and the 64-pin limit; (4) an own
  always-on host with one code copy (question 5).
- **Mailbox with TTL: not now.** With the version-vector sync every unsent line waits on the device that made it, and the
  wake helper already starts a closed PC through the relay (`devices/wake.ts`, `sleeper.ts`). A mailbox would need storage
  that survives restarts, would break "stores nothing", and helps only devices that are never online at the same time.

## 3. Target design

### 3.1 Two number lists and one ID shape
- **Users**: one list, next free number forever – CEO = 1; employees and AI agents are users too (one org tree, "the same
  system"). Table `users(n, kind human|ai, name, title, manager → users.n, role ceo|member, status)`; person and agent
  details stay in their tables keyed by `n`. Agent folders become `agents/<n>/`. (Built differently, §4 "Built": person
  and agent rows keep their ids and folders; `users.ref` names the row.)
- **Devices**: one list – `devices(n, user, kind pc|phone|web, name, key, commOnly, addedBy, addedAt, removedAt)`.
  Every device of a person is technically identical. Phones, a person's browser, push subscriptions and ADB phones stop
  being separate stores: ADB phones stay caps of the PC they hang on.
- **Everything new** gets `user.device.counter`, e.g. `1.3.58` – the 58th change user 1 made on device 3. One counter
  per user and device covers every kind; an entity's ID is the stamp of its creation, each later change takes its own
  stamp. Stored as TEXT, used as-is by chats, tools and the AI. Files stay content-addressed (sha256); context item ids
  (`m1`, `t17`) stay – they already are short counters.
- **The AI hears a legend once** in the prompt ("Users: 1 Noah (CEO) · 2 Manager (AI) · … Devices: 1 Noah's PC · 3 Pixel
  (phone, communication only) …", capped, the rest via `devices.list`/`people.list`). Tools take `device: 3`; no names,
  no `'this'` (the current device is in the legend); `resolveDevice` shrinks to a number check.
- **Who gives numbers**: any device that accepts a pairing (§3.4) – the next free number it knows. Two devices that
  cannot reach each other might give the same number in the same minutes; the earlier acceptance keeps it, the other
  device takes the next free number at its next link and re-stamps its few entries (one small routine).

### 3.2 Keys and trust
- Each device keeps its Ed25519 key (`devices/identity.ts`, private half under the host keychain).
- **Company key** (Ed25519): made with the company; its private half travels to every connected device inside the
  channel, like plan logins. **Company ID** = 9 digits of its fingerprint (today's `remoteIdOf`). **Personal ID** of user
  n = 9 digits of `H(company key ‖ n)`. Both shown on the Devices page; no device Remote IDs, no trees, no chains.
- **Certificate** = the company key's signature over `{device n, user n, device key}`. It proves membership to strangers:
  the relay groups presence by company with it, and a requester checks that the device answering a typed Company or
  Personal ID really belongs to it.
- **Link trust = the devices list.** A handshake succeeds when the other key is in my devices list and not removed. A
  device I have not heard of yet shows its own list row, signed by the device that accepted it; I take it when that
  signer is in my list – the same row would arrive by sync anyway. So devices pair to the company, any device can admit,
  and a removed device's copy of the company key buys it nothing: it is refused everywhere and cannot sign rows anyone
  takes.
- **Authority**: any device may add a new member and a device for a new user or its own user (that is Accept) and may
  rename itself; changing roles or managers of existing users is taken only from a device of a CEO user. Removing a device
  was too until 23.12.2026; since then every device of a user of the company removes any other. What a link carries is the user's access (§3.5), never the device's.
- **Communication only** (`devices.commOnly`): no tools, no computer use, no agent moves or runs there; settable only
  while no agent has the device as a home (refused with the agents' names otherwise).

### 3.3 The relay after the rebuild
Register with the device key (as today) plus the certificate; the server checks it, derives the Company ID and groups
presence by company: every device of a company sees the others online with their seen address. Each device also names
the Personal IDs it answers for – its own user's, and on a CEO user's device every user's (≤ 256) – so a code finds
someone even while that person's own devices are off; the server needs no roles.
Devices send the fingerprints of removed devices with their hello (bounded); the server gives those no presence. Find by
Company or Personal ID returns devices of that company / user; sealed pairing messages stay as today. Protocol v2 is
additive: v1 stays served until the version floor of §3.5 removes the old apps.

### 3.4 Pairing – one flow, two codes
1. The Devices page shows **Company ID** and **My ID** (Copy, QR) and one field **"Enter a code"**. The first run shows
   the same field ("Connect to an existing company").
2. On the new device the person types a code (or scans the QR). Lookup: LAN hello first (kept as a transport, the
   "PCs on this network" list goes), then the relay.
3. Every online device that may accept shows the request with the same 4-digit code as the new device (question 2):
   for **My ID** – the person's own devices and every CEO user's device; for the **Company ID** – every device of the
   company. The first answer wins; the others drop the row.
4. Accept: name the device; for a Company ID join also name the person and pick where they stand – under a human or an
   AI employee (the org picker of the Team page). The accepting device makes the user (if new) and the device number,
   signs the certificate, hands over the company key and the devices list in the sealed answer, and the new device links.
5. Sync brings everything else. Remove on any device of the company (until 23.12.2026: a CEO's) writes `removedAt`; links end everywhere at once.

Goes: address connect, the nearby list, `pwa.link` + 6-digit code, `people.invite`/`people.join` and their host to-dos,
Team › Add person's own QR flow, "Invite a device", roster/siblings/mirror/company-admit/company-facts, ID trees and
chains, per-device Remote IDs, device tokens for phones (the channel identifies the device). `devices.connect` stays for
agents as "enter a code".

### 3.5 Sync – one mechanism for every unit
- A **unit** is `(kind, key) → state` with `v` (stamp `u.d.c` of its last change) and `at` (time). Rows, secrets, settings
  sections, plan logins, readings, tabs, file manifest entries, removals – all units. One index table holds the newest
  change per unit; deletes are units with state `null`.
- Each device keeps a **version vector** `seen[u.d] = c`. At link-up both send their vectors; each sends the units whose
  newest change from `u.d` is past the other's entry and that the other's user may have, in a fixed kind order (users,
  devices, chats, messages, tasks, …); after the batch the receiver raises its entries to the sender's. A new change goes
  at once to every linked device. No 2-minute rhythm, no cursors, no "version changed, start from zero".
- **What both already hold does not travel again** (built 30.11.2026). A device's first start stamps what it held before
  the sync at 0 with its own stamps – in slices, one block of counters each; the agents' records in the background
  (`sync/local.ts`, `kinds/record.ts`). At a link-up between CEO PCs, a kind with more than 16 such units goes by
  **digests of key ranges** first (`sync/digest.ts`): equal ranges send nothing (the claim covers them, each side keeps its
  own version), a differing range is split in 16 down to 16 units, which are compared key by key with hash and version;
  only the states that differ travel, the same state only moves the version. The content hash is the unit's canonical
  JSON without what stays on one device; a record entry's is its row alone (originals come when needed). Measured on a
  copy of company-2 (423,000 units, the notebook simulated by the same data with 70 differences): the first link-up
  moves 0.66 MB in both directions instead of 347 MB each way; the first start stamps in 39–70 s, 6–15 s of it at once
  and the record in the background, instead of 352 s blocking; a later start's look takes 0.3 s instead of 13 s.
- **Conflict**: newer `at`, then the larger stamp. Merge hooks only where needed (settings first-link keep, cookies).
- **The vector is the receipt**: a line is "on device 3" when device 3's vector covers its stamp – no timeouts, no "not
  sent". Tombstones go when every device's vector passed them.
- **Access**: one function `mayHave(kind, unit, user)` – a CEO user everything, a member their chats (from the join or
  the whole history), their tasks, names of people and devices, the shared-plan logins rule (`plan-peers.ts`). A changed
  membership sends that chat's units once (a backfill); the vector stays valid.
- **Phones keep a window** (recent lines per chat, open tasks, people, devices); a device with a window forwards only
  its own entries, so nobody adopts an incomplete vector. Older lines come by RPC.
- **Live work** stays presence, never stored: pulse every 5 s, dropped after 15 s – the same frame for every device.
- **Agents**: an agent runs on one device at a time (a lease field in its unit); any of its homes takes the lease when
  the holder has been gone ≥ 2 min. Its record entries carry their own stamps, so two devices' work merges by ID – no
  "settled" gate, no branch rows; the agent still gets one line when that happened. Schedules fire where the lease is.
- **Version floor**: the hello carries the protocol number; below the floor a link is refused with "update" (the UI
  and the AI name the device and its version); the device's own updater still works. The 88 compat branches go.

### 3.6 One file engine
Manifest entries are units (`file`, `root:path` → `{sha256, size}`); bytes are pulled by sha256 in 1 MiB pieces from any
device that has them, written by one temp-and-rename writer. Roots are configuration:

| Root | Holders | Conflict | Notes |
|---|---|---|---|
| `data` (theme, prompts, modes, agents, memory, skills, mcp/mail json) | CEO devices | newer wins | today `files.ts` |
| `blobs` | any device, on demand | content-addressed | today `blobs.ts` |
| `home:<agent>` | the agent's homes | keep both ("from <device>") | filters, 256 MiB cap |
| `browser:<agent>` | the agent's homes | cookie merge hook | sealed at rest |
| `logins:<plan>` | devices sharing the plan | newer token hook | mode 0600, never logged |
| `send:<id>` | one target device | never overwrite | `devices.send_file`, a one-entry manifest |

### 3.7 Phone protocol – data only, one frame set
- The phone link is the same link as PC ↔ PC: same handshake, same channel, same sync (with a window) and the same
  frames: `call`/`answer`/`error` (RPC for actions and older pages), `have`/`units` (sync), `live`, `piece` (file
  bytes), `beat`. No HTTP over streams, no stream windows, no `/ws` Hello with a token, no second socket for phone use
  (`phoneUse.request/reply` are calls on the same channel).
- The page reads only its local store (IndexedDB; `ui/pwa/chat-copies.ts` grows into it) – the chat design.
- **One TS link core** in `shared/link/` on WebCrypto (Node 22 and browsers have Ed25519, X25519, HKDF, AES-GCM): used by
  the runtime and by the iPhone web app. Android (and Swift, if kept) port only relay socket, handshake, channel and
  frame pass-through to the page; generated test vectors keep them byte-exact.
- Ways: stored/seen address direct, else relay tunnel. WebRTC stays PC ↔ PC; on phones it goes (question 4 – built 02.12.2026).

## 4. Migration of existing installations

One converting version N: it ships the converter and the new sync side by side and links to other N devices only; older
peers hear "update". Version N+1 removes the converter. Steps:
1. **Freeze**: once every device of the company that was seen in the last 14 days runs N – or a CEO presses "Convert
   now" – any CEO device starts: a last catch-up with every online CEO device, compare a digest of the old IDs, wait while
   they differ (sync converges).
2. **Table**: computed the same way on any device: users = the owner 1, then people and agents by creation time; devices
   by pairing time; old entries become `author.0.k` – device 0 means "before numbering", `k` counts that author's entries
   by creation time and old ID. Two devices in sync make byte-identical tables; the first table seen wins.
3. **Spread**: the table is a one-time unit, signed with the company key, filtered per user like any unit.
4. **Apply** in one transaction per device: primary keys and every reference column (devices, people, agents, chats,
   messages, tasks, schedules, spaces, accounts, wakes, runs, `context_items.pc`, `managed_paths`, `calendar_sources`,
   tokens, push subscriptions, JSON columns, kv keys with ids), folders `agents/<old>/` → `agents/<n>/`, exact old-ID
   matches inside agent memory files. Then the company key and certificates are made, old pins and trees dropped.
5. **Phones** re-enrol at their first link with an N device (number + certificate), after an app update.
6. **One fallback for everything** (a device that missed N, a conflicting table, a failed apply): keep the device key,
   drop the synced data, pull the company fresh; local-only rows (runs, wakes, read marks) are lost, logged once in
   STATUS.md. No second ID format and no translation table survive N.

### Built 30.11.2026 (P4) – users and devices get numbers, nothing else is renumbered

**Decision.** Steps 2–4 above are not built. Users and devices get their numbers (what stamps, vectors, the legend and
`device: 3` need); existing chats, tasks, messages, agents and people keep their ids for ever (the tasks plan §2.2/§4);
every new synced thing gets a stamp from its birth. Why, by the owner's rules:
1. *One id per thing.* An id that never changes is one id. Renumbering gives every old entry a second id at the moment of
   conversion, and every place that holds the old one outside the tables – agent memory files and SYSTEM.md, notes, a task
   id the person wrote down, an exported chat.json, a bridge's link, a phone's outbox – then points nowhere or needs the
   translation table the rules forbid.
2. *Short numbers used as-is.* A stamp is used as-is from its birth, an old id as-is too; both are opaque text and
   nothing branches on the form (`isStamp` only where an outside value must be told apart, e.g. a notification's tag).
3. *Least risk to the real data.* Company-2 alone (1.6 GB) holds 15,545 messages, 751,260 run items and 382,262 context
   items; a renumber would rewrite most of them plus folders and memory files, on devices that first have to agree on one
   table (freeze, table, spread). The converter as built writes two small lists (26 users and 14 devices at most on the
   owner's data) and no other row.
4. *Simplest robust mechanism.* No freeze, no spread, nothing to delete in N+1: the converter is the function every start
   runs for rows without a number (`runtime/numbers/ensure.ts`), and two devices' lists meet by the one rule that also
   settles two acceptances made while apart (§3.1, `merge.ts`).

**How.** Migration 120: `users(n, ref, kind, added_at, added_by)` (name, title, manager, role and status are read from
the person's or agent's own row – no copy), `devices.n / user_n / added_by / added_at / comm_only`, `stamp_counters`
(this device's counter per user, local, written before a stamp leaves). Migration 121, one transaction, idempotent:
numbers the existing rows in an order every device of a company computes alike – users: the owner (`human`) 1, then
people and agents by creation time (id on ties; archived and invited ones too, numbers are for ever); devices: the PCs by
the time their id carries (`newId('dev')` at a PC's first start, so the company's first PC is 1), then phones and browsers
by pairing time; removed rows and an employer's PC (`joinedAs: 'employee'`, another company) get none. Numbers then come
in at the doors where users and devices come in today: `DevicesRepo.upsert` (pairing, a phone or browser accepted, the
roster, this device's own row), a hire (`Org.create`), a person added (`PeopleService.save`, `ensureOwner`). New agents,
spaces, schedules and chats take `syncedId` – this device's next stamp of the acting user – **once P6 switches it on**
(`createNumbers({ stampIds: true })`, off until then): before the sync takes the lists first, two linked devices can hold
the same number for a while – a PC that joins numbers itself 1 at its first start, an employee's PC numbers its own
company – and today's sync would merge two different chats both called `1.1.1` into one row (the unit test of an
employee's PC hit exactly that, `UNIQUE constraint failed: conversations.id`). With the lists taken first at every link,
the later device moves and re-stamps before any other unit travels. Until then those ids keep the old shape.

**Example (company-2, the owner's main company).** Users 1 = `human` (CEO), 2 = `ag_n032ch2x` (Lukas, the first Manager),
3 = Clara … 26; devices 1 = teydra-server, 2 = teydra-notebook – both PCs compute the same two numbers, since both hold the
same two PC ids – and 3–14 the phones by pairing. Lukas keeps `ag_n032ch2x`, his folder `agents/ag_n032ch2x/` and every
line and chat he wrote; the legend says "2 Lukas (AI, Persönlicher Manager · …)". The first chat made on the server after
the update (with stamps on) is `1.1.1`; a chat Lukas starts on the notebook is `2.2.1`; a phone known only to the notebook that also took
3 there moves to the next free number at the two PCs' first link and re-stamps nothing (phones make no stamps before P8).

**Where two devices still differ** (phones known to one PC only, an agent made on one PC while the other still ran the old
version, a device paired twice while its acceptors were apart), the lists settle at the devices' first link: `numbers.take`
merges a whole exchange (the same entry keeps one number; of two entries with one number the earlier `addedAt` keeps it,
the other takes the next free number above both lists), and `numbers.put` – the way P6 keeps the lists, as units keyed by
number – stores one entry that won by the version order, the local holder of that number moving to the next free one.
Every number given or moved is announced as `numbers.changed`, so the sync sends it on; a moved PC or user re-stamps its
stamp ids and every reference to them, whole or quoted in JSON (`restamp.ts`). Only stamps that are some row's id are rewritten: a CLI
version "2.1.332" in `managed_paths` and `kv` – found on the owner's data – looks like a stamp and stays.

**Fallback.** The device key is never touched; `db/upgrade.ts` makes its pre-update copy before 120/121 run; while a
device has no number (a failed numbering, a fake) `syncedId` hands out an old-shape id and nothing waits; a wrong list is
set right by the next `take` from any linked device of the company – the lists are pulled fresh, no data is dropped.

**Proven** on copies of the owner's four databases (schema 114 → 121): 120 + 121 took 412 ms on company-2 (1.6 GB) and
25 / 13 / 11 ms on companies 3–5; every table besides `meta` is byte-identical by a content hash of all its rows; a second
run numbers 0 users and 0 devices; a worst-case re-stamp (user 2 and device 1 moved) changes 0 values on all four
(251 ms on company-2, rolled back). Not switched to stamps yet: messages (the page makes a line's id – the one-id rule of
the chat store – until pages and phones stamp themselves, P8), tasks (after the tasks lane's "nothing branches on the id's
form"), people (`isPersonId` is a form check in ~60 files), knowledge items, accounts and calendar rows.

## 5. Implementation packages (in order)

Another session edits `devices/mesh.ts`, `mesh-retry.ts`, `rendezvous/relay-client.ts`, `sleeper.ts` and
`apps/android/**` right now (first part committed as ded9fcf8). Merge claude/schlank-20261126 and origin/main (own phone
UI) into the base before P3.

**P1 Relay facts fixes** – goal: no device waits 90 s after a network switch; the host never sleeps under its devices.
Areas: `rendezvous/relay-client.ts` (watchdog 60 s, beat echo), `devices/connect-signals.ts` + keepalive tick (address
fingerprint → nudge), `services/remote-relay/src/relay.ts` (text beat), README, the TeleCoding copy. Size S (~+80/−20).
Risk low. Removes: nothing big. Collides: relay-client.ts (other session – after its commit), TeleCoding repo.

**P2 Version floor** – goal: one check at the hello instead of 88 branches. Areas: `devices/handshake.ts` (protocol
number), refusal text in `devices.list`, Settings › Devices and STATUS.md; delete the branches listed in the sync
research (sync/ 29, devices/ 12, remote/ 8, pwa/ 3, other runtime 14, UI 22), `sync/notify.ts`, `no-method.ts`,
`login-refusals.ts`. Size M (~+60/−900). Risk medium (an un-updated PC stops syncing – intended, it says why).
Collides: `mesh.ts:404`, `tasks/watch.ts:176`, `feedback/service.ts:90`, `ui/lib/rpc.ts:156`, `ui/lib/store-events.ts:131`,
`ui/hosted/connection.ts:335` (other session's files – do those last).

**P3 Shared link core** – goal: one TS implementation for Node and the iPhone web app. Areas: new `shared/link/`
(handshake, channel framing, seal, SAS, frames) on WebCrypto; `devices/handshake.ts`, `channel.ts`, `rendezvous/seal.ts`,
`remote/sas.ts` become imports; `ui/hosted/{crypto,channel,tunnel,sas,relay}.ts` go; vector generator for Java/Swift.
Size M (~+700/−1,600). Risk medium (byte compatibility – vectors first). Removes the TS duplicate. Collides:
`ui/hosted/connection.ts`, Android tests (vectors only).

**P4 Numbers and the converter** – goal: §3.1 and §4. Areas: `shared/ids.ts` (stamp generator replaces `newId` for
synced kinds), `users` table + migration (next free number after 115; integrator renumbers), store repos, `people/*`,
`org/*`, `tools/placement.ts`, `devices/list-tool.ts`, the prompt legend (`context/environment.ts` – other session's
file), the converter island `runtime/convert/` (removed in N+1), `dev_` checks (`roster.ts:54`, `discovery.ts:105`,
`pair-proof.ts:45`, `rendezvous/service.ts:175`, `RemotePair.java:63-65`). Size XL (~231 files touched). Risk high.
Removes: prefixes, `isId`, name resolution, four device stores. Collides with almost everything: run when no other wave
is open.

**P5 Company key, certificates, two codes, one pairing flow** – goal: §3.2–3.4. Areas: `remote/*` rewritten around
`sas.ts` (find, join, requests), `rendezvous/phone-pair.ts`, relay protocol v2 (server + client), Devices page
(`DevicesGroup.tsx`, `connect-rows.tsx`, `connect-text.ts`), first-run card, Team pages, Android `pair/*`,
`ui/hosted/pair.ts`, `commOnly`. Size L (~+1,200/−3,500). Risk high (the front door; old apps must keep v1 until the
floor). Removes: `code.ts` trees, `company-admit.ts`, `company-facts.ts`, `sync/roster.ts`, `siblings.ts`,
`remote/mirror.ts`, `nearby.ts` list, `people/join.ts`, `remote/todo.ts` joins, `pwa/pair-code.ts`, pwa pairing,
`PersonJoin.tsx`, address connect. Collides: relay-client.ts, `mesh.ts`, `apps/android` (other session), anton/company-switch
(pairing texts).

**P6 Version-vector sync** – goal: §3.5, in four steps: 6a engine + users/devices/chats/messages/tasks (the chat
design; delivery receipts in the UI), 6b remaining rows, secrets, settings, logins, readings, tabs, 6c agent record with
leases (drops `ledger-branch.ts`, `ledger-settled.ts`, `settled-state.ts`, takeover's settled gate), 6d tombstone cleanup.
Areas: `devices/sync/*` → island `devices/sync/` with `units.ts`, `vector.ts`, `access.ts`, `kinds/*`; `ui/lib/store.ts`.
Size XL (~+2,500/−5,500). Risk high (data). Removes: `stamps.ts`, cursors, the 2-minute rhythm, `home.ts` link kinds,
`employee.ts` special paths, `held-push.ts`. Collides: `ui/lib/store.ts`, `store-events.ts`, chat views (other session).
*Merged into round Schlank 01.12.2026 (after P5, P8, P9).* The roster went with P5 (the devices list is a unit, lists
first); the company key, the rows signed about a device and the signed removals stay `company.state` (runtime/company) –
the rows are per receiver and needed at the handshake, before any sync, and a removal carries its author's signature so
any device may pass it on while each receiver checks the author (a unit's access checks the sender) – moving the key and
the removals alone would leave two mechanisms instead of one. A phone's `device.upserted` (P8) runs the units' link-up
alone, its window is one rule (`shared/window.ts`) for sender and phone. The lease never goes to a communication-only home
(P9, `home.ts goesOn`); STATUS.md keeps P9's device lines and adds the Sync line by number with UTC times. The refused-rows
receipts of Einfach-Runde 2 point 8 went with `rows.ts` (failed units come again: `engine.retry`, holes); back-soon.ts
(point 7) now skips a link-up's two heavy looks – the data files' rescan and the home projects' lists. Stamp ids stay off
where an employee link exists: P5 keeps an employee's PC from before a company of its own lists, and the sync takes every
employee link as another company's (no lists exchanged), so `1.1.1` there and here would be two things under one id –
missing is that link becoming one company's (the employee's PC joins the lists and re-stamps, `numbers.join`).
*Built 02.12.2026 (one company).* Every link is one company's: `engine.peer` is the device and its user by the numbers
list – the "another company" handling (`foreign`, `asMember`, `toward`, the `-n` vectors, `fromAbroad`, re-stamping
arrivals) is gone, lists go first on every link (a member's too; a member's device adds users only as members), and stamp
ids are on everywhere. A device accepted on a member's device is numbered as the user Accept named (`remote/accept.ts` hands
that user to the numbers door, `giveDevice`), never as that member's own: a new member's PC there is a colleague's, whose
row names no person – the accepting device lists it and never links it, the company's devices hold it as the new person's. An employee's PC from before switches once (`devices/sync/switch.ts`, carried out in `lists.ts`):
its first lists exchange with a device holding the company's lists – which sees the asker's own device belong to `human`
of its lists while its own list gives it to a member, and may place it (a CEO user's device, or one of that user's own) –
is answered with the company's lists and its numbers there, and it takes them with `numbers.join` (its person is that
user, its own agents, people and devices above the company's numbers, its stamps re-stamped, the sync's versions and
vectors renamed); it accepts that only from its employer's PC or one of its own devices that switched first. Device rows
take their relation from the lists after every exchange (`company/rows.ts settleAll`; a colleague's PC is never linked
and reaches only what every link does). The perspective swap stays (the question P6 left): rows never carry user numbers
(P4), and `human` in a row is the person of the device holding it – the runtime (141 files), the UI (60) and agents'
memory read it so; dropping it means renumbering `human` and the person's id in member devices' rows and files, the
second id P4 refused. The users list carries names (`users.facts`, migration 127) for a device without the record; a
token-only browser and a person phone from before P8 are numbered devices of their person (127); a phone without a scope
is refused in its handshake (`PhoneLinks.may`); a unit whose call kills the link is isolated (`isolate.ts`). Proven on a
copy of company-4 (19,696 rows kept, switch and link-up 3.3 s) and in `sync-switch`, `sync-isolate`, `one-company-127`.

**P7 One file engine** – goal: §3.6. Areas: new `devices/files/` (`engine.ts`, `roots.ts`, `hooks.ts`); `files.ts`,
`file-io.ts`, `blobs.ts`, `share-project/tree/take.ts`, `share-browser.ts` (transport part), `send-file.ts`,
`receive-file.ts`, `logins.ts` (file part), `paths.ts`. Size L (~+600/−1,800). Risk medium. Removes seven engines.
Collides: little (sync folder only).
*Finished 02.12.2026 (P6/P7, the last own protocols after a link-up):* an agent's home project and browser sign-ins are
units – `home:<agent>:<path>` → {sha256, size, mtime, vv, by, home} and `home:<agent>@<n>` (device n's word why it does not
mirror), `browser:<agent>` → {sha, size, d} – only between the agent's homes (`access.ts` → `files/roots.ts homePeers`), a
new home gets them once (`backfill.ts backfillHomes`); bytes by `sync.file` ops `home`/`browser` through the one engine (a
browser state into memory, `pullBytes`). Departure from "keep both by agreed versions": each home file carries its own
version vector, so an offline home that missed several changes takes the last without a copy, two homes that both changed
it keep both ("name (from <device>)", the writer's name), and a removal never beats a change it did not see – for that a
removal keeps its vector (engine: `Kind.removal`, a tombstone with its state; `Kind.forget` when the tombstone goes). A
folder that goes is held (nothing removed elsewhere), one replaced, new or back starts fresh (what differs stays beside,
what is missing comes). Gone: `sync.share`, `share.ts`, `share-project.ts`, `share-take.ts`, `share-tree.ts`,
`share-browser.ts`, their `afterLinkUp` step, `files/engine.ts Arrivals`, the old `decide`/`newer`.

**P8 Phone protocol** – goal: §3.7. Areas: `rendezvous/phone.ts` (streams go), `http/peer.ts` `/peer/phone`, Android
`relay/StreamProxy.java`, `UseLink.java`, `PcVersion`, `PhoneConnection.java`, WebRTC files; `ui/hosted/{http,ws,streams,
bridge,rtc,rtc-signal}.ts` and the service worker's relay; `ui/lib/rpc.ts` over frames; phone tokens and scopes from the
certificate. Size XL (~+1,500/−5,000 across three languages). Risk high (every phone). Collides: `apps/android/**`,
`ui/hosted/connection.ts`, `ui/lib/rpc.ts` (other session), origin/main own-UI branches, `feature/ios-*`.

*Built 30.11.2026 (P8).* The frame set is `shared/link/frames.ts` (call/answer/error/cancel/live/beat; vectors
`test/link-vectors/frames-v1.json`, checked by desktop and Android); `LINK_PROTOCOL` 3 – a phone or PC below it is told to
update, PCs at 2 still link with PCs at 3 (floor stays 2). PC: `runtime/devices/phones` (one RPC connection per phone with the
scope its row gives – `scope.ts`, the relation of its user to this device's user, no token; answers and live frames to the
phone's newest channel, `phoneUse.request` as a call from the driver's bus request, `devices.call` reaches a linked phone,
beat 15 s); `rendezvous/phone.ts` serves frames, streams gone; pairing issues no token, rows carry no token hash
(`company/rows.ts`), a person's phones are their device rows. New calls: `files.piece`, `phone.ui`/`phone.uiPiece` (the iPhone
web app's interface over the link into its worker's cache – the worker relays nothing), `blocks.sandboxDoc` (an ```app frame
served by the phone's own shell). Page: `ui/lib/rpc.ts` over `pwa/phone-link.ts` (hosted `ui/hosted/link.ts`, Android
`{t:'link'}` over the port), the phone side of the sync with a window `ui/pwa/units.ts` (answers sync.lists/have/units/seen).
Android: `relay/PageLink` routes page, app (negative ids) and device on one channel, `relay/Entrance` serves only the app's
own UI and frames, `phoneuse/UseLink` on PageLink (no second socket). The page reading only its units and phones without
WebRTC followed on 02.12.2026 (below).
*Built 02.12.2026 (phone-local):* the page reads only its local store. A row is read the same on every device
(`shared/model/from-row.ts`: the PC's repositories and the phone read messages, chats, members, tasks, agents and people with
it); `ui/pwa/unit-views.ts` is the per-kind step from a unit to a view (a chat's summary is made on the phone from what it
holds: the newest line's time, unread after the line the 'reads' unit names, open tasks, a task's room); `ui/pwa/local-page.ts`
reads the units into the page's signals at start and applies every change a batch or a pruning makes. Inside a phone app
(`ui/lib/local-store.ts`) `loadAll` asks only for what no unit carries, a chat opens without a page, the chats', lines',
tasks' and agents' events change nothing (the units do), and the device copy keeps only the rest – one store, forgotten as
one on 4403. A PC's seq is that PC's own, so a line's place on the phone is its time (`chat-order.ts placedLocally`, the time
a run's answer gets again when it ends); the two calls that named a seq take a line's id from a phone: `messages.list
{before}` (older lines outside the window) and `chats.markRead {messageId}` (the one door `chat-lines.ts markRead`). The
desktop window and a browser outside a phone app load by call as before. Not built: a member's phone counts no unread lines
(read marks go to the owner's own devices only and a person's cursor is per PC), and its people come by call (its window
carries no people rows); the devices list stays a call (it carries live link states).
*Built 02.12.2026 (answer 4, the owner: build it).* No WebRTC on phones: a phone links by a stored or seen address directly,
else through the tunnel. Gone: Android's libwebrtc (`ch.threema:webrtc-android`, its ABI filter, compressed native packaging,
licence text) and `relay/{PageRtc,RtcEngine,RtcPipe,RtcPlan,RtcSignal,RtcWay,WebRtc,WebRtcConfig}` with their tests and the
interop run; the iPhone web app's `ui/hosted/{rtc,rtc-signal}.ts` (it now always tunnels – an HTTPS page opens no socket to a
device's address); the PC's phone-only answering (`PhoneRtc`, `acceptRtc`, the 'rtc' path in the counts) and the native
iPhone app's unused `Rtc.swift`. Stays: PC ↔ PC (`pc-rtc.ts`, `rtc-socket.ts`; `rendezvous/rtc.ts` keeps only the shared
guards, their tests moved to `test/native/rendezvous/rtc-guards.test.ts` against two PcRtc ends). The per-phone counters are
the health signal: a phone past a quarter of the meeting server's daily tunnel budget per device (256 MiB) is marked
(`overShare`), the state goes out once and STATUS.md says it in one `fallback` line (`root/status.ts`).
**P9 AI facts, communication only, taking over** – goal: the AI knows the devices and sets up its own fallback. Areas:
prompt legend + one STATUS.md line per link state (`root/status.ts`), `devices.list` (numbers, `commOnly`, homes, lease),
tool gate for `commOnly`, skill text "devices": when an agent's only home is a PC that may go off, add a second home or ask
the person. Size S/M. Risk low. Collides: `context/environment.ts`, `root/status.ts` (other session).
*Built 30.11.2026:* one check `devices/comm-only.ts` that every door asks – a tool call (`tools/placement.ts` place, this
device or the target PC), a turn (`agents/dispatcher.ts` pump: the wakes wait, `numbers.changed` resumes them), an agent's
place (`org/service.ts`: a move, a new home, a hire) and the flag (`company` setCommOnly: refused with the agents' names,
one without a device counted on the device that made it); `devices/agent-homes.ts` – where each agent runs (the row's
device = P6c's lease) and is at home – feeds `devices.list` (`agents`, `homeFor`, `commOnly`, `oneHome`) and STATUS.md's
Devices part (`root/status-devices.ts`: one line per device by number, linked / waiting / outdated / removed since a UTC
time, and a communication-only device an agent still runs on). Skill text: app-guide › Devices, system-doctor.

## 6. Open questions for the owner (with my recommendation)

**Owner's answers, 30.11.2026:** 1 yes, 2 yes, 3 yes, 4 yes – **5 no**: no own host; the meeting server stays mounted in
the TeleCoding relay on Render. Instead the free part of P1 keeps it awake and quick: the server's 30 s text beat that
every client echoes (inbound traffic for a host that sleeps) and the PC watchdog at 60 s. A change of the server code
goes into both copies (`services/remote-relay` here and the TeleCoding repo) and is deployed there by the owner.

1. **Does every connected device hold the company key – employees' PCs and phones too?** Recommended: yes ("trust your
   employees or don't connect them"; any device can accept). A removed device is refused everywhere because trust is
   the devices list, not the key. Offer a manual "new Company ID" for someone who left on bad terms.
2. **Keep the 4-digit code that both screens show while pairing?** Recommended: yes. A 9-digit ID can be faked by
   trying keys (~10⁸ tries); the glance at four digits is the only guard against the meeting server or a network in the
   middle. It costs one look, no extra step.
3. **One iPhone path?** Today there are two (the hosted web app and the native `apps/ios`, never run on a real iPhone).
   Recommended: the hosted web app stays the iPhone path (no Apple account, shares the TS core); the native app
   follows only once it ran on a real phone. The PC-served browser access with its own pairing goes with it.
4. **Drop WebRTC on phones?** Recommended: yes once the per-phone traffic counters (`rendezvous/phone-traffic.ts`)
   show relay bytes well under the daily budget for a week – phones now move only data. Keep it PC ↔ PC for files. It
   removes libwebrtc from the APK and ~1,500 lines.
5. **Own always-on host for the meeting server?** Recommended: yes – a small paid instance (~5–7 € a month) of the
   existing Dockerfile, not mounted in TeleCoding; one code copy, no cold starts or surprise restarts. A free host
   carries the load (memory only, a few KB per device) but its sleep and restarts are the delays the owner feels.
