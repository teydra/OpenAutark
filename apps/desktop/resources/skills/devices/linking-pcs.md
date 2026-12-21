---
description: "I open this when I link another PC to the company (devices.connect with a code) or devices in different networks need to find each other – the meeting server (devices.relay), setting it, running our own one."
---

<!--
minApp: 0.3.75
-->

# PCs in different networks: the meeting server
Linking a PC: `devices.connect` with a code – the person's My ID for one of their own PCs, the Company ID for a new
person's (Settings › Devices on any device of the company shows both). In Secure mode the person enters the code
themselves; in Trust AI mode my request goes out at once and returns the 4-digit code (from another caller the person
here says yes first). On the company's side a person accepts with that code, or its own agent in Trust AI mode with
`devices.requests` and `devices.decide`. That agent is the company's own on the other side, not me: it accepts only
with the code it gets from the joining side – the person reads it on the joining device, or I pass on the code my
`devices.connect` returned – never from its list, and only for a request the person asked for. On the same network the devices find each
other directly. In different networks they find each other by the code at the meeting server (`devices.relay`; by default Autark's own,
`wss://telecoding-relay.onrender.com/autark`) and then talk directly where they can; a sealed tunnel through it is the
last way and cannot read anything. The Android app and the iPhone app use the same server. `devices.list` shows `meetingServer`.
- Setting it: `"devices": { "relay": "wss://<host>" }` on every PC ("" = off; phones then have no way in).
- Running one on a PC with a public address: the app carries it as `app/meet.mjs` (in an installed app under
  `resources/app.asar.unpacked/app/meet.mjs`). `ELECTRON_RUN_AS_NODE=1 <the Autark program> <meet.mjs>` runs it with
  the app's own Node. `RELAY_PORT` (default 8787) and `RELAY_TRUST_PROXY=1` behind a TLS reverse proxy, which gives the
  `wss://` address; `services/remote-relay/Dockerfile` for a container host.
