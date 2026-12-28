---
description: "I open this when I link another PC to the company (devices.connect with a code) or devices in different networks need to find each other – the meeting server (devices.relay), setting it, running our own one."
---

<!--
minApp: 0.3.76
-->

# PCs in different networks: the meeting server
Linking a PC: `devices.connect` with a code – the person's My ID for one of their own PCs, the Company ID for a new
person's (on a device of the company: My ID in the profile menu, the Company ID under Team, +; before 0.3.77 both in
Settings › Devices). The new PC then shows a code: 4 digits after the
link of the QR code, which names the company, 8 after the plain digits. It is typed on a device of the company, in the
row that asks to join, and Accept lets the PC in. In Secure mode the person enters the Company ID or My ID on the new PC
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
`wss://telecoding-relay.onrender.com/autark`) and then talk directly where they can; a sealed tunnel through it is the
last way and cannot read anything. The Android app and the iPhone app use the same server. `devices.list` shows `meetingServer`.
- Setting it: `"devices": { "relay": "wss://<host>" }` on every PC ("" = off; phones then have no way in).
- Running one on a PC with a public address: the app carries it as `app/meet.mjs` (in an installed app under
  `resources/app.asar.unpacked/app/meet.mjs`). `ELECTRON_RUN_AS_NODE=1 <the Autark program> <meet.mjs>` runs it with
  the app's own Node. `RELAY_PORT` (default 8787) and `RELAY_TRUST_PROXY=1` behind a TLS reverse proxy, which gives the
  `wss://` address; `services/remote-relay/Dockerfile` for a container host.
