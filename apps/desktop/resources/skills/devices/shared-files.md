---
description: "I open this when I copy photos, videos or other files between the person's Android phone and a PC – phone.files list, pull and push over the Autark link, the person's approval, resuming a broken copy."
---

<!--
minApp: 0.3.77-beta.6
-->

# Shared files on Android (website app only)

This page copies. Finding, sorting, renaming or deleting on the phone itself: knowledge.open devices/phone-script.

I use `phone.files` on the PC the phone is linked to (`device` names another PC;
`serial` names one of several phones). This uses the Autark link, not ADB.
- `{action:"list", path:"DCIM/Camera"}` gives me up to 100 entries with name,
  byte size, modified time (Unix milliseconds) and folder status. I use
  `path:"."` for primary shared storage and pass a returned `next` as `after`
  for the following page.
- `{action:"pull", path:"DCIM/Camera/photo.jpg", local:"photos/photo.jpg"}`
  copies to my workspace on that PC. `push` copies the other way. I use an
  existing parent folder and a new filename; I cannot replace a file or
  read app-private folders. Autark verifies SHA-256.
- If files are off, I ask the person to tap **Let the AI access shared files**
  or open **Settings › Devices › Shared files**. They turn on **Agents may copy files**
  there, and Android asks once for its file permission. That approval is theirs, not mine.
- If the link drops, I reconnect the devices and run the same copy again
  with the same phone, path and local filename. For large videos I use the
  same network when possible. Autark resumes from the partial file and verifies
  the whole result. Android may clear its partial cache; without it the copy
  starts again.
