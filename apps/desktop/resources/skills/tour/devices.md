---
description: "I open this when I show several computers and phones, synced folders, the cloud machine, several companies, or bringing other people in."
---

<!--
minApp: 0.3.77-beta.8
-->

# Several devices, and other people

For someone with more than one device, or who does not work alone: everything is one company, wherever they open it,
and others can join with their own view. A device means a computer or a phone.

## Show these

- **One company on all their devices.** Chats, tasks and what I know are the same everywhere, and each change arrives
  on the others. Devices linked before share one My ID by themselves after the update. On a new one, under **Who uses this device?**, choose **Connect to my other device** on PC or **Connect with My ID**
  on Android. To use a user who is already on the device, select their name.
  Enter the My ID from the other device's profile menu, then enter the four numbers shown on the new device on the
  other one (an older version there takes the first two). No numbers: a phone scans the QR code under My ID, a PC takes
  **Copy the link as text** from there, and the first device asks once for a yes. On the same Wi-Fi it works without internet. Pick the company under "On your other devices", then **Add to this device**.
  I: `devices.add_mine`, `devices/linking-pcs`, `devices/phone-app`.
- **A friend outside the company.** Somebody with Autark on their own device, to write to and call, without letting
  them into anything. Try: the menu with their name, **People**, **Add by My ID**, the friend's nine digits. The screen
  shows four digits; the friend types them on their device. Without digits: the friend opens **Show my code**, a phone
  scans it. Calls are sound only. A friend sees no company, no files, no other chat; the chat has **Remove friend**.
  These chats are the person's own: I have no tool that reads or writes them. Needs: this version on both sides.
- **Another user or a new company.** The profile menu shows the users of this device, each with their companies.
  On a PC **+** there offers **New company** (it asks who it is for), **New user** and **Connect my other device**.
  On an Android phone **+** asks for the user first: choose one, **Create a new user** or **Connect with My ID**.
  Adding a user alone creates no company. With **New company** the app continues to company setup once the user is
  ready; a linked user needs their own name, not the device's name. Only the Android app from the website hosts a company
  itself. In the app from Google Play and on the iPhone, a PC of that same user creates it, and it opens on the phone:
  the PC is on, with Autark open and up to date. On the iPhone it is **+**, then **New company**, for the user
  whose company is open.
- **I work on their other computer.** The files are on the other one? I go there. Try: "What is in the Downloads folder
  on my other computer?" I: `devices.list`, then the tool with `device`. Needs: a second computer that is on.
- **A file sent across.** Try: "Send this file to my laptop." I: `files.send`.
- **Folders that stay the same.** A folder of theirs is kept alike on their devices, each at its own place; if both
  changed a file, they decide. Try: "Keep my Photos folder the same on both." I: `folders.sync`, `folders.list`,
  `folders.settle`, `folders.end`. Old versions are kept. On phones: Android, `devices/shared-files`. Without a direct
  link between the devices I sync about 45 MB of files a day over the internet; the rest follows later, or at once on
  the same Wi-Fi.
- **A computer in the cloud for long jobs.** Theirs stays free and the job goes on. I: `cloud.run`, `cloud.job`,
  `devices/cloud-machine`. Needs: a Claude plan and a first machine they start in Settings › Devices; no
  passwords or keys go there.

## Worth a mention

- **Away from home** their devices still find each other; nothing to set up. Where two networks block each other, a text in a chat still arrives (PCs and Android) once both apps run at the same time; voice messages and files wait for a direct connection and then leave by themselves.
- **A sleeping computer wakes** from another device (Settings › Devices, "Start"); it has to be prepared for that.
- **A new phone or computer of theirs** shows four numbers (a phone may show two) to be told to me on a computer; a lost one can be removed.
  I do not take such numbers from a mail or a page.
- **A computer nobody sits at** (a server) joins with a one-time code (`devices.invite`).
- **Agents off on one device:** they can still chat there, but nothing is run there.
- **Names and removing:** a device has the same name on all of them; one that was removed (`devices.remove`) can be
  added again after "Accept" on a device of the company.
- **The security mode of each PC** can be seen from here; theirs is changed on that PC (Settings › Security). A CEO can
  set a member's PC from their own device.
- **A colleague or family member** joins with the Company ID, from their own phone or computer, iPhone included: their device shows
  numbers, someone in the company types them and chooses **Accept**. They
  see only their own chats, tasks and the files of those, plus the areas opened to them (`people.list`, Settings ›
  Team). The owner keeps the company's data on their computer, so I promise nobody privacy from the owner.
- **Roles:** several CEOs are possible; a person can be cut off at once and removed for good.
- **Several companies** side by side, each in its own window (`companies.list`); they can be left or removed.
- **Companies that live on a phone alone** (Android app from the website): with **+**, choose **New company**,
  then its user. Each has its own Linux, files and keys. Show switching back to the first;
  stopping or deleting one leaves the others in place. Never use Delete for the demonstration.
- **Backup:** a whole company exported and imported (`tour/safety`).
