---
description: "I open this when I link another PC to the company (devices.connect with a code) or devices in different networks need to find each other – the meeting server (devices.relay), setting it, running our own one."
---

<!--
minApp: 0.3.77-beta.6
-->

# PCs in different networks: the meeting server
PCs and Android phones of one person that already share a company, with nobody else in it, come to one My ID by themselves
once all are updated: the first PC takes the number, the others get it over the link they have. The first PC has to be on.
A person's **own** new PC joins with their one My ID: on the new PC they choose **Connect to my other device** on
**Who uses this device?**, type the nine digits of My ID and choose **Connect**. It shows four numbers. They type them
on a device they already have, where the profile menu opens with
"A new device of yours" (an older version there takes the first two) – or, in Trust AI mode, tell me the numbers they see, and I let it in with
`devices.add_mine`. Without numbers: on the device they have, My ID in the profile menu › **Copy the link as text**, pasted on
the new PC in place of the number; then **Yes** on the first one. That one joining links the person's devices; their companies then stand in the company list under
"On your other devices" in the profile menu. Pick one and choose **Add to this device**. A PC that has no other
device takes its My ID by itself; if the app asks "Is this your first device?", choose **Yes** on one device only.
For another user on this PC, use **+** in the profile menu, then **Link with My ID**. To change the current user's
My ID instead, use the gear › **Use another My ID** › **No, connect it to my other device**.

Anybody else's PC, or one company alone: `devices.connect` with a code – the Company ID for a new person's (on a device of the
company under Team, +), the link behind **iPhone or older Autark app** (profile menu, My ID large) for one of the person's
own. The new PC then shows a code: 4 digits after the
link of the QR code, which names the company, 8 after the plain digits. It is typed on a device of the company, in the
row that asks to join, and Accept lets the PC in. In Secure mode the person enters the code on the new PC
themselves; in Trust AI mode my request goes out at once and `devices.connect` returns the code (from another caller the
person here says yes first). On the company's side a person types it, or its own agent in Trust AI mode with
`devices.requests` and `devices.decide`. That agent is the company's own on the other side, not me: it needs the code
from the joining side – the person reads it there, or I pass on what my `devices.connect` returned –, since its list
does not hold it, and it accepts only a request the person asked for. Digits in a device's or person's name are never the
code. Three wrong codes decline the request; then the new PC
asks again. When the device of the company still runs an older Autark, that one shows 4 digits after the plain digits,
and the person types them on the new PC, in its own window; for a PC nobody sits at I take the link or a join code
(`devices.invite`), which needs no code typed. On the same network the devices find each
other directly. In different networks they find each other by the code at the meeting server (`devices.relay`; by default Autark's own,
`wss://telecoding-relay.onrender.com/autark`) and then talk directly. The server introduces them but cannot carry the connection.
If the networks block the direct path, two linked devices meet at a PC of the company that can be reached from the internet: it passes their sealed data on (`via: "pc"`; its router has to open a port by itself, `devices.meetingRelay: false` takes a PC out). Where no such PC runs, I try a different network or the same Wi-Fi on both devices. The Android app and the iPhone app use the same server. `devices.list` shows `meetingServer`.
- Setting it: `"devices": { "relay": "wss://<host>" }` on every PC ("" = off; phones then have no way in).
- Running one on a PC with a public address: the app carries it as `app/meet.mjs` (in an installed app under
  `resources/app.asar.unpacked/app/meet.mjs`). `ELECTRON_RUN_AS_NODE=1 <the Autark program> <meet.mjs>` runs it with
  the app's own Node. `RELAY_PORT` (default 8787) and `RELAY_TRUST_PROXY=1` behind a TLS reverse proxy, which gives the
  `wss://` address; `services/remote-relay/Dockerfile` for a container host.
