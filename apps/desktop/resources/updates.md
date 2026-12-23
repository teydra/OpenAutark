# Autark updates

One section per version, newest first. Each says what changed and, for what an older version may have left behind on a
PC, how it shows, how I check for it and how I fix it. With every new version the personal manager reads the sections
since the version its PC ran before, looks through its company and puts right what it finds. A release adds its section
here before it ships (the release check looks for it). A beta version (X.Y.Z-beta.N) has its own section; the official
one after it names what came since its last beta, for who skips the betas reads their sections too.

## 0.3.76-beta.8
- A script that keeps its own line for heavy work waits only there (2.1.131): since 0.3.76-beta.7 I also held back every script with "heavy" in its name (`heavy.ps1` here) while memory was short, up to about 12 minutes, though it waits for its turn and for memory by itself. Calls that run nothing heavy on this PC, such as a job made ready for the cloud, waited as well. Now they start at once. Builds, tests, type checks and installs I start directly still wait for each other while memory is short. Check: a note or brief that says to use `slot.ps1` in place of `heavy.ps1`, or `slot-detached.ps1` in place of `heavy-detached.ps1`. Fix: nothing breaks if it stays, both names do the same; take the sentence out.
- A command that shows no sign of work is noticed (2.1.204): when a command I started brings no output for 5 minutes, and nothing in its processes uses the processor, moves data or starts, I hear so once, a minute or two later. A background command wakes me with it, or reaches the part of me that started it; a call that waits on a command (`shell.exec` with `wait`) answers at once instead of staying to its end. Nothing is stopped: I look at the end of its log and then stop it or leave it. Leaving it is right for a server, a watcher or a place in a line, and when its work runs where this PC cannot see it (WSL, SSH, a container). And the usual time limit (600 s, in the background 3600 s) no longer ends a command that still works: it goes on, up to 3600 s, in the background 24 h, and I am told once. A `timeoutSeconds` I give stays exact. The person's "Stop all" ends my background commands and cloud jobs too, and I read that after they pressed Resume; until now they ran on. Until now a command that hung on a question or a lock was noticed only when its limit ended it, and a long build was cut off in the middle of its work. Check: a note or skill that says to give every long command a `timeoutSeconds` only so that it is not cut off, or to look at a background command every few minutes. Fix: take that out where the command's work runs in processes of this PC. It stays where this PC cannot see the work (WSL, SSH, a container) – there the usual limit still ends a command without output –, and where a command must end at a certain time.
- Cloud jobs of parts (6.1.11): when a cloud job that a part of me started ends, that part reads it and goes on; my main turn is no longer woken for it. A part with nothing else left to do waits, also for hours, and its page says "Waiting for the cloud job …" with the job's name. The job runs on while Autark is closed, and its end still reaches the part after the next start. Stopping a part also ends its cloud jobs, and one still on its way to the machine is called off there, also after a restart; when the machine does not confirm a stop, the job says so instead of "stopped". After the person's "Stop all" whoever started a job reads once that it was told to stop; on a task that was paused with it I read that when work on the task goes on. When Claude Code stays signed out on this PC for 10 minutes, whoever waits for a job there is told so once and goes on without it; the job's end still comes after the sign-in. Jobs I start in my main turn wake me as before. Check: a note or a skill of ours that tells a part to end at once and leave its cloud job to the main turn, or to keep asking `cloud.job`. Fix: correct it: the part ends its turn and goes on when the job ends.
- Meetings without a direct way (2.1.139): a PC of the company passes sound and pictures on between people whose networks let nothing through directly, guests with a link too; no server is needed. It does so only while a meeting runs and only between the people of that meeting: nobody gets into the home or company network through it. Its router has to open the way by itself (UPnP, NAT-PMP or PCP), and on Windows the firewall has to let Autark in already; Autark takes the PC that fits, and another one when that drops out. With camera on, 10 Mbit/s of upload carry about 4 people, 20 about 6, 40 about 8. `settings.update {"devices":{"meetingRelay":false}}` takes a PC out. Everybody in the meeting who uses the app needs this version; a guest needs only the browser. Check: a meeting in which people on mobile data or in a company network see only themselves. Fix: update their Autark, and switch on UPnP in the router of a PC that stays on. Networks that let only web pages through still need a relay at the meeting server.
- Faster start (3.1.8): the window has its data within a few seconds again, also in a company with much work or many synced files. Every start read the whole record of what the agents did (20 to 50 seconds on one PC) and looked up every synced file one by one (another 10 to 18 seconds); now both are found at once. The first start of this version can still take as long as before: it makes its safety copy and then reads that record one last time. Nothing is deleted. A start that is slow anyway says why in `logs/runtime.log`: the lines `reconciled` and `runtime ready` give the milliseconds of each step. Nothing to repair.
- A member takes a to-do back (3.1.55): on a PC that is only a member's workplace, a to-do they made there themselves and then delete or make private goes from the company's PCs too; until now it stayed there, open and readable. Shared again, it comes back. The steps under it stay with the company as to-dos of their own meanwhile, and stand under it again once it is shared again; on the member's PC nothing moves. What the company gave them stays with the company, whatever they do with it on their PC. Older ones follow by themselves the next time the PCs connect, once both run this version. Check: a member says that a to-do they deleted or made private is still in the company's list. Fix: where the PCs have connected on this version and it is still there, it was made before to-dos carried their PC's number, or on a PC or phone of the company's; delete it there when the member asks.
- One-time codes in several small fields (3.1.57): where a sign-in page takes a code in fields of one character each, what an agent sees of the page now hides every digit of it, in its own browser, in the side tabs and in their screenshots. In the text it reads from a window on a PC or from a phone's screen, that holds for codes from the secrets catalog. Ordinary numbers on such a page stay readable. Small one-digit fields that hold no code, such as a birthday split into eight, can be hidden with them. Nothing to repair.
- The time zone and the notes about a CEO on all their devices (2.1.200): `profile.timezone` and `profile.notes` (how they want to be spoken to), changed in one company of a PC, now also reach that CEO's devices that hold only another company of that PC, as their picture does already. Until now the other companies on that PC took the change over and did not send it on, so such a device, for example a phone's Linux, kept UTC or the notes from before. A UTC that is only a server's own setting is not sent on this way. The PC where the change is made needs this version and has to hold both companies: a change that came in from another device goes no further. A change from before is not sent again by itself. Check: on one of the CEO's devices the times on the Tasks page are hours off, or an agent there speaks to them as they asked not to be spoken to any more. Fix: set the right value there with `settings.update`; later changes made on a PC that holds both companies reach it.
- Phone, the black cover (3.1.58): `phone.act` press `show` takes it off and gives the person the phone as it is, open if I had unlocked it; the phone then locks when its display goes off. Until now nothing I could press took the cover off a phone I had unlocked, so to the person it looked dead. `phone.status` says `covered: true` while the cover is up. It needs a phone app newer than 0.3.76-beta.7; with an older one I press `lock`, then `wakeup`, and the person unlocks it. Nothing to repair.
- Direct connection after a start (5.1.7): a PC asks the router to open its port, so that a phone away from home reaches it directly. Where the router refused that once, or the network was not up yet right after a start, the PC gave up until its next start, and the phone stayed on the slower way through the tunnel the whole time. Now it asks again after 1, 2, 4 and so on, at most every 30 minutes, and the opening for IPv6 stands whenever there is none for IPv4. An opening is also removed now when the router missed its last renewal; before, it could stay open for up to half an hour after the PC had closed it. A router that opens no ports at all changes nothing. Nothing to repair.
- A PC stays findable from outside the home (5.1.9): when a device was taken out of a company, its PC could tell the meeting server for about half a minute that it cannot be found, and a phone on mobile data did not reach it then. Now a moment in which the PC cannot read its own state changes nothing at the server, and the log says so once ("meeting server keeps what it was told"). A meeting server of one's own now takes 40 connections from one home or office instead of 10: every company on every device holds one, so three PCs and three phones with three companies each were too many. Check: a server of one's own that answers "busy" to some devices of one home. Fix: update that server, or set `RELAY_MAX_PER_IP` there.
- A phone installed again, or a device that joins again (2.1.163, 5.1.13): when a PC had slept with a link that still looked open, the new entry of a phone could end in place of the old one; now a link counts only from the time it began. And a device that joins a company it is already in keeps what the person once confirmed about it, so its field "Companies" goes on offering their other companies. Check: that field stays empty on a device although the person has companies on their others and all run 0.3.76-beta.7 or newer. Fix: connect the device to the company once more and have the person press Accept in Autark's window on their own PC in that company.
- A waiting step says what it waits for (2.1.189): where a step's line and time show – chat header, live bar, an agent's Activity, a part's page, the phone –, a wait reads "Waiting for the checks of PR 975 on GitHub" or the `why` its agent gave the command, instead of "Wait for command run_…", with a still grey ring and "waiting 17 min" beside it. The same holds for a command that waits for free memory and for a part whose turn is over while its command runs. A command that takes longer than its first wait can now go to the background while it runs: `shell.exec` with `wait: <id>` and `background: true` keeps its id and output, and its end brings me back; it no longer ends with my turn. Long waits given the old way work as before. Nothing to repair.
- Updates on a PC whose agents never stop (2.1.190): a downloaded update waits for working agents at most 15 minutes, then Autark restarts by itself; their turns end cleanly and go on after the start. Until now it waited for a moment in which no agent of any company worked, and on a busy PC that moment did not come for a whole night. A person is not cut off: while they use the PC, are in a call or type (on the phone too), it waits. A newer version now takes the place of one that is downloaded and waiting, with beta versions on Autark looks every hour, and an automatic restart that was called off is tried again. Check: Settings › About shows the version; `logs/main.log` says `the restart waits: …` with the reason. A PC still on an older version needs Update pressed once, or a moment without work.
- The line after an update or a restart (6.1.10): "Updated to … · 2 tasks continued" now also counts a chat whose agent was cut off in the middle of its answer and goes on; before, it counted only tasks and said "0 tasks continued" although the work went on. When nothing was cut off, there is no number.
- Commands after a dropped task (1.1.43): when an agent dropped its task and went on working in the same turn, every later start or end of a turn on that task ended its background commands ("[ended: its task was dropped]"), also those started long after the drop, such as the ones of its parts. Now a drop ends what ran when it came – background commands, commands still waited for (one in its first wait when that wait is over; one that still waits for memory does not start), and cloud jobs that wait; a cloud job that runs already is asked to stop –, and what starts later goes on. A person's Stop still ends all of it, also what started after the drop, and now also on a task that is already done. Check: a background command of mine whose log ends with that line though it started after the drop. Fix: start it again.
- Agents on a phone keep going (2.1.101): after a restart of the phone, an update of the app, or when Android ended the app, they are back without anyone opening Autark; "Stop" in the notice and a switch turned off stay off over a restart too. At most three turns with Claude Code or Codex run side by side on a phone and the others wait there and start by themselves, because Android ends programs beyond 32 of all apps together; agents on an API key never wait for this. A command that Android ended says so. When agents start on a phone, Android asks once whether Autark may ignore battery saving: "Allow" keeps them at work behind a dark screen. Needs the app from the website, 0.3.76-beta.8. Check: agents on the phone stop although nobody stopped them. Fix: close other apps; on Android 14 or newer Settings → Developer options → "Disable child process restrictions"; on a Samsung also Device care → Battery → Background usage limits → Never sleeping apps; on a Xiaomi App permissions → Background autostart.
- Work with a time on a sleeping phone (2.1.101): where agents run on a phone, a to-do, a reminder or a repeating task with a time starts on time also while the phone lies dark and no agent works. The app sets an alarm of Android's for the next one and moves it when the time changes; before, such work could begin late, when something else woke the phone. "Stop" in the notice and the switch take the alarm away, so nothing begins then. Needs the app from the website, 0.3.76-beta.8. Check: work with a time on the phone that began late, or a task that was set up only to keep the phone awake for it. Fix: on Android 12 Settings → Apps → Autark → "Alarms & reminders" on; drop the task that is no longer needed.
- Agents on a phone get a screen of their own without a PC (2.1.101): where a phone runs agents and Full access is on in its Autark app (Settings › Devices, Android 14 or newer), `phone.open` there answers `screen: "second"` as on a PC: the person goes on using the phone, or it lies locked. The first `phone.open` fetches adb onto the phone, once (about 20 MB to load, 53 MB kept); until it is there the app opens on the person's screen and `why` says so. No other app on the phone reaches that adb. Needs the app from the website, 0.3.76-beta.8. Check: a note, task or skill saying that a second screen needs a PC. Fix: correct it.
- A short tap stays a tap (2.1.101): on a phone or a touch screen, a tap on Send while the page was busy could open "Send as important", and the message stayed in the field, unsent. The same could happen to every button with a menu behind a long press, and a short tap on the mic could send the recording. The long press now waits until the page is free again; on a free page it still takes half a second. Nothing to fix; a message that was left unsent this way still stands in its field.
- A call whose PC is gone ends by itself (2.1.25, 7.1.6): when the PC that runs a call with an agent is switched off, crashes or loses its network, the device in the call hangs up 30 seconds after it noticed, closes the microphone and shows "The connection dropped and the call ended. Tap Talk to call again." Before, the live voice went on and the microphone stayed open, because the sound runs directly between the device and the voice's provider. A PC that falls silent without a word is noticed within seconds when the person sends or opens something, else after a minute at most. A link that is back in time changes nothing, and what the person said into the break is sent then; before, such a line could end the call at once. Check: the person says a call ended by itself with that line. Fix: see whether the PC that ran the call was off or offline at that time; nothing else to repair.
- A phone in a call, in a company with several PCs (7.1.7): when the phone's link to the PC that runs the call breaks for some seconds, the phone stays in the call and its page goes back to that PC as soon as the link is there again. For the way back a live voice needs this version's phone app. Hanging up on any of the PCs now takes the phone out of the call on all of them; before, the call could stay open on both. Check: a call that still shows a phone nobody talks on. Fix: update Autark on all PCs of the company and the phone app, then hang up once more.
- The microphone and speaker chosen for calls count for the people in the call too (2.1.124). Before, they counted for the agents' voice only: other people were heard on the default speaker, and they heard the default microphone. Another one picked during a call is taken at once, and Mute holds while the microphone changes. One that is unplugged gives way to the default after about a second. The web page for guests has no choice yet. Check: others hear the wrong microphone, or the person hears them from the wrong speaker. Fix: choose it in the call under the button for the audio devices; it stays chosen for the next calls on that device.
- The phone answers "Hey Autark" with a short vibration (2.1.201): it comes the moment the two words are recognised, before anything shows, on the open, the locked and the dark phone, also on silent and with touch feedback or notification vibration off. From then on the phone takes down what is said, so nobody has to look at it. If a locked phone then finds that the words were not said, it vibrates twice and drops the take. With "Without the words" on, the vibration comes only once the phone knows that Autark is meant. Check: "Hey Autark" works, but the phone never vibrates. Fix: turn vibration on in Android's own sound settings; while that is off, Android drops it.
- "Hey Autark" that was written down wrong (8.1.3, 8.1.5): speech recognition does not know the name and often writes something else ("Hey Ottawa"), or leaves it out; such a call was dropped. Now the phone has the name alone heard once more, up to three pieces of one to one and a half seconds out of the four that are sent anyway. The ChatGPT login for dictation on the phone hears them, or without one the PC with the speech recognition it has; the small speech model that nobody chose does not count. Where the text only sounds near the name, the small AI model on the PC is asked twice, and only two clear yes answers keep the call. That part needs this version on the phone and on the PC. Check: the phone vibrates, then vibrates twice more and does nothing, although the person did say the words. Fix: see that the PC the phone is linked to has this version and a ChatGPT plan signed in; then say the name a little closer or slower.
- A reminder after "Hey Autark" keeps "at noon" and gets no time nobody said (8.1.4): in French "Jeudi à midi" often lost its time, and "remind me tomorrow to buy milk" got 09:00 or midnight in several languages. The time is now a small question of its own to the model, one more request to the person's own plan for each spoken sentence. Check: reminders made by voice with 0.3.76-beta.7 whose time the person did not say, or that have none although they said noon; the words stand in the task whole. Fix: set the time the words name, or take it off.
- "Hey Autark" with the screen off uses less of the phone's processor (2.1.171): the microphone is read four times a second instead of a hundred, the part that knows the name rests while the room is still, and no timer runs. The name is heard up to a quarter of a second later. With no PC in reach the phone tries again about every ten minutes, so after a longer time without one it can take that long until it listens again. Android's green microphone dot stays. Nothing to repair.
- Words for a task that was removed meanwhile (8.1.10): said after "Hey Autark", they now go to whoever fits them; before, they came back into the bubble as "Not sent.". Nothing to repair.
- An Android phone that leaves a company (8.1.8): the ChatGPT login a PC gave it for dictation now leaves too. With "Forget this phone" it goes at once. When the company removes a phone that is linked at that moment, or ends its person's access, it goes at once too: the PC says so before it closes the link. Until now it stayed on the phone, encrypted, until it ran out after ten days at most. That is still so for a phone that is off or out of reach when it is removed, unless the company is forgotten on it. The Forget comes with this version's phone app; the removal needs this version on the phone and on the PC it is linked to. Nothing to repair.
- Speech on this PC, Parakeet TDT 0.6B v3: since 14 December every install of it failed at the end of the download ("is larger than expected"), because the project that publishes the model replaced its file under the same name. It installs again (488 MB, about 670 MB on disk). A PC that already has the model keeps and uses it; nothing is downloaded again. Check: a person, note or task saying Parakeet cannot be installed, or that another speech model was taken for that reason. Fix: Settings › General › Speech models on this PC, add Parakeet if it is still wanted; correct the note.
- The profile menu is one menu on the PC and the phone: at the top the person's picture, name and a gear. The gear shows the account in the same place, no pop-up: picture and name to change, and the person's own devices with the same Remove as in Settings › Devices, but none for the device they are on and, on the phone, none for the PC it is connected to. Under a company stands only the person's name, on the PC too (the @name shows when the row is pointed at). The small plus in the line below adds a company (new, connect or import; on the phone the scanner – the row "Add a company" is gone). The company name, the pencil and the count "2 of 3 PCs online" no longer stand at the top; which devices are online stands in Settings › Devices. On the phone the usage rings moved down to right above Settings. My ID stays in Settings › Devices. Nothing to repair.
- A company has its name and logo on every person's phone (2.1.199): somebody who joined a company that is not their own saw "Unnamed company" on the phone, without the logo, and with two such companies the rows looked the same. The phone now shows the company's name and logo and the person's own picture. A phone that already shows "Unnamed company" corrects itself when that company is opened once, after its PC has this version. Nothing to repair.
- A PC taken out of a company notices it (5.1.19): until now it went on alone, its agents worked and its window showed the company as if nothing had happened. Now it hears it at once, or, when it was off, as soon as it reaches a PC of the company again; the CEO's PCs wait 30 days for it at the meeting server. Its agents and their background commands stop, and its window says "This device was removed from …" with "Delete from this device". Nothing is deleted by itself, and the person can add the company again in a new folder ("+" beside the company name, or "Add to this device"); the old folder does not come back into it. The removed PC and the PCs that tell it need this version. Check: a PC taken out before this version still shows the company and its agents work. Fix: update it and a PC of the CEO and let the two meet once; where that changes nothing (the company no longer keeps that removal, or the removed PC knows none of its PCs), delete the company there by hand.
- Companies on your other devices (5.1.11): in a company from which very many devices were deleted, a goodbye that still has to take a device off the list is no longer the one that is dropped when that list is full. A company added by hand in the very moment "Add to this device" ends is not taken for a half-added one any more. "Delete…" now says that adding it again needs a current Autark on the other devices. Nothing to repair.
- Calls on an Android phone: loudspeaker and volume (2.1.195, 2.1.193): a call with an agent starts on the loudspeaker when no headset or Bluetooth device is connected, also when it was answered from a ring; there the phone's call system kept it at the ear. The call screen has a Speaker button beside Mute: one tap switches between the loudspeaker and the earpiece, or the headset when one is connected. That choice holds for the rest of the call, unless a headset is connected later: then the sound goes there. The agent's voice is heard although the media volume is at 0, and the volume keys change the voice. After the call each output gets the volume from before back; one that was used earlier in the call and not at its end gets it back once it is in use again (the call volume of the loudspeaker: after a later call there). While a real phone call has the sound, no volume is changed. It comes with this version's phone app. Check: the person hears an agent only quietly, at the ear or not at all in a call on their phone. Fix: update the phone app; if it stays, read the `call phone sound` lines of that call in the PC's log: `route` is where the sound goes, `call` and `media` are the two volumes, `owner` says who leads the sound (`telecom` is the phone's call system, `app` is Autark).
- The last moment of a call (2.1.197): when the person hangs up, the meeting is closed or the line drops, the live voice stays up to about 10 s more, without a microphone and without playback. It is told that nobody hears it any more, and may still hand over what is open from the call. For the person the call is over at once. An agent that ends the call itself gets no such moment, and a new call ends it. What an agent was given in the call already comes with a later request, so it does nothing twice. The PC that runs the call and the device it was held on need this version for it; otherwise the call ends as before. Check: a request from the last seconds of a call that reached nobody. Fix: read `call voice last turn` in the PC's `logs/runtime.log` for that time (`due`, `handed`), and do what the call's own lines ask for.
- A website opens the passkey window only after a click (12.1.2): a page in the browser panel could open the system's passkey window by itself, also from a tab out of sight, and on Windows that window locked all of Autark until someone pressed Cancel. Now a request goes through only right after a click or a key press in that page; signing in with a passkey after a click works as before. If a site says that the passkey was refused, a second click on its passkey button is enough. Nothing to fix.
- The Tasks page and its status line (12.1.2): "Join" for a running call, "Agent work stopped" and the like lay over the calendar's top bar, so Today, the week, Day/Week/Month and "+" could not be clicked. On that page the line now stands at the bottom right. Nothing to fix.
- Notices on phones follow the settings (3.1.22): the phone apps showed notices the person had left out: finished work and replies that are not in "Push for", in quiet hours, or with notifications off. The PC now tells the phone which ones may interrupt; it needs this version on the PC and in the phone's app. Nothing to fix.

## 0.3.76-beta.7
- Companies on your other devices (2.1.180, 2.1.181): a company made or joined on one device no longer appears on the person's other devices by itself. Settings › Devices ends with a folded field "Companies": all companies the person has on their other devices, each with "Add to this device" (on a phone "Add to this phone"): one tap, no code, one entry in the list. If the device that has the company is off, the row names it. A busy PC may need up to five minutes to start the company: the row says it is still being added, also after the page was left, and a second tap adds nothing twice. Devices already in a company stay in it. "Delete…" now offers "Delete from this device" and "Remove <person> from <company>" (before: "Only this device", "All my devices"). The first works with no other device online too: the data goes at once, and a signed note takes the device off the list as soon as a PC of the company is reached. A device the person deleted the company from comes back with one tap; one taken out from another device needs an Accept there. Both sides need this version. Check: a person who misses a new company on their phone or second PC, or a note or skill that says new companies come by themselves. Fix: Settings › Devices › Companies on that device; correct the note.
- git with the GitHub sign-in (2.1.101): once the person has signed in under Settings › Apps › GitHub, git in an agent's shell uses that sign-in at https://github.com by itself: private repositories can be cloned, pulled and pushed, on PCs (git 2.46 or newer; an older one works as before) and on a phone that runs agents. In Secure mode the person is asked first. The token stands in no file, log or address; I put none there either. An employee's phone does not get the company's sign-in. Check: a note or skill that puts a token into a repository's address or a file, or a repository whose `git remote -v` shows one. Fix: set the address without it and correct the note.
- The agents' files on the phone (2.1.101): where a phone runs agents, Android's Files app shows "Autark" among its places, with the agents' work folder (`Workforce`), to open, copy, rename and delete. Names that begin with a dot are not shown, so a repository copied out comes without its history. Android does not delete a folder with a repository in it, nor one that holds only hidden files: I do that when the person asks. A folder moved to another app takes along only what is shown; the hidden files stay on the phone. Needs the app from the website, 0.3.76-beta.7. Nothing to repair.
- A finished meeting recording that could not be brought into its chat, for example because a file was in use, is tried once more about a minute later (2.1.124). Before, that happened only at the next start of the app; if the second try fails too, the next start still does it. And a recording left from before whose log could not be read at a start, or no longer said which call it was, was deleted then with its sound; now its folder stays when there is sound in it, and a later start brings it in once the log can be read. Check: a recording that was stopped and is missing from its chat. Fix: start the app once more on the PC that recorded; after five runs of the app without success (the one that recorded counts too), or when its log no longer says which call it was, its folder stays there, under `recordings` in the company's data folder, with the sound in it.
- What the phone does with the words after "Hey Autark" (2.1.99): "Call Thomas" rings at once, and "Stop" hangs up. A dictation goes on until "Mission complete", the same in every language; without it the words wait as a draft in the bubble after 20 seconds of quiet. A thought to note ("note that …", "notiere dir …") needs no end word: five seconds of quiet send it. Check: the person says a dictation was never sent. Fix: tell them the end word, and send the draft from the bubble.
- "Hey Autark" understands any wording in any language (2.1.169): a small AI model on the PC reads the whole sentence together with the person's chats, agents, rooms and open tasks. "Den Thomas, bitte ruf ihn jetzt an" calls him, "tell Builder that …" goes to Builder's chat, "send it to the task about the phone" into that task, "remind me tomorrow at nine to …" becomes a task with that time, and a request that names nobody goes to whoever fits it. When it is unsure, or two names sound alike, the phone asks back and rings nobody. A locked phone writes to no person and into no task that others read; an agent gets those words instead. Where the words go and when needs phone app 0.3.76-beta.7. Check: the person says only an exact "Call <name>" works, and everything else stays as a draft in the bubble. Fix: no model answered; see in Settings that a plan is signed in on that PC and not at its limit, then send the draft from the bubble.
- Android, where "Hey Autark" listens (2.1.99): while the switch is on and the bubble is there (the round button is enough), the phone listens in every app, after Autark was swiped away and after a restart from the first unlock on. Turning the switch on takes the locked phone and the dark screen with it; a phone that had it on before keeps listening only while unlocked, until the person turns on "Also while the phone is locked" below it. Needs phone app 0.3.76-beta.7. Once the person puts the bubble away, it rests; the round icon at the top of the app, or turning the switch on, brings both back. Check: the person says the phone does not react. Fix: the row in Settings › General says what is missing (the bubble, the microphone, or "Use this phone" in Android's Accessibility settings), and turning the switch on leads there.
- Phone, full access from anywhere (2.1.145): with "Full access" on in the Autark app on the phone (Settings › Devices, website version, Android 12 or newer), the app carries ADB over Autark's own link. The second screen, `phone.install`, `phone.apps`, `phone.setting` and my own `adb -s` commands (`phone.connect` with `phone`: its number gives the serial) then work wherever the phone is, on mobile data too, with no cable, no shared Wi-Fi and wireless debugging off. The person sets it up once on the phone; after a restart it comes back by itself on a Wi-Fi it knows (Android 12 asks each time). Needs phone app 0.3.76-beta.7 and adb on the PC. Check: a note, task or skill saying that ADB or the second screen needs USB or wireless debugging on the same network. Fix: correct it.
- Messages after a crash (3.1.37): a message whose turn took the app down began again at every start, without end. After three crashes in a row in the same place it waits now: its chat says so in one line with `Take it up again`, and a new message there goes on too. Nothing is lost; an ordinary restart, an update or a shutdown of the PC does not count. A task pauses in that case as before. Check: such a line in a chat. Fix: find what brought the app down (the logs) before anybody takes it up again.
- A corrected result (3.1.46): `tasks.save` with a new `result` on a to-do I closed myself replaces the old one; until now it answered ok and kept the old one. What a person or a colleague closed stays, and the call says so; a result on an open to-do needs its `status` done or dropped. Check: a closed to-do whose result I corrected later and that still shows the first one. Fix: give the result again.
- Second screen through another PC (3.1.42): `phone.open` with `screen` now also goes through a linked PC that has the phone; on the betas of 0.3.76 it answered that the other PC needs 0.3.76, although it could do it. The PC that calls needs this version, the one with the phone 0.3.76-beta.1. Check: a note or skill that says the second screen works only on the PC with the phone. Fix: correct it.
- Input recordings (3.1.42): when the phone is still locked after an entry, a batch in `phone.act` stops there, so the same recording never uses up a second try by itself. An entry that stopped part-way can leave digits in the field: empty it before the next try. Nothing to repair.
- API keys on two PCs (3.1.42): when an agent changes a key's value on one PC while the person edits the same account on another, "Plan credits" and their yes no longer come back onto the changed key once the two PCs meet. Both PCs need this version for it. Check: a key marked as plan credits that nobody marked since its value changed. Fix: the person takes the mark off, or sets it anew.
- Phone and Mac settings (3.1.42): "Don't ask" stands at a phone's screen row too, and a synced folder's row says how many files are still to come. On a Mac the files row in the window for its rights counts as off only when macOS itself refuses. Nothing to repair.
- Input recordings in Android 17's own prompt (2.1.74): a recorded pattern or PIN now goes into the prompt an app like SimplySign raises there too. Android 17 keeps the Autark app out of it, so for that prompt alone Autark uses the phone's ADB link (Full access in its Autark app, USB or wireless debugging) beside the app's own touches, by itself; the call stays `phone.act` `type` with the handle. Without that link nothing is touched, and the answer says that the link or the person is needed. A prompt that opens with the fingerprint is taken to its pattern first. Best with phone app 0.3.76-beta.7: with an older one the bubble may lie over the prompt, and then the answer says so. Check: a note, task or skill saying that on Android 17 the person has to enter it. Fix: correct it, and offer to set up the ADB link once where it is missing.
- Plans from the person's other PCs (2.1.164): Settings › Models in each company also lists every plan the person signed in to in any of their companies, on any of their PCs that is in this company, each with "Use" and the PC's name; for a PC that is off, Use waits until it is on. Only the person who signed in to a plan is offered it, and only where the PC can show that; in doubt it is not offered and they sign in once. Only the person can press Use. Each other PC asks once, at the PC that holds the plan: "Is … your PC?"; the answer stays there and can be changed. In a company with another CEO, plans of other PCs are not offered yet. Every PC needs this version for it. Check: the person misses a plan of another PC in the list. Fix: update that PC, answer its question in Settings › Models there; a plan from before this version that came from another PC, or lies in a company with other people's PCs, shows once the person signed in to it again.
- An agent's own picture in calls and meetings: with `call.show` it shows a screen, one app's window, an area of the screen, an image or a video in place of its look, to everyone there, phones and guests on the meeting link too. A video plays with its sound. The person sees what is shown, makes it large with a tap and ends it with Stop; it ends with the call as well. It passes the switch for messages to other people, a capture also the one for this PC's apps. Check: a person sees an extra participant with the agent's name. Fix: that PC or phone runs an older version; update it. Check: a note that says an agent can show nothing in a call. Fix: correct it.
- `call.outside` with a window: words that fit several open windows now return their titles to pick from; before, the first one was shared. Check: a skill or routine that shares by a word such as "Chrome". Fix: name more of the title.
- "Stop" is a sentence like any other (2.1.153): said in a call or typed in a chat, "Stopp" interrupts, pauses and holds nothing any more – no word list, no red Stopped panel, no "continue". It reaches the agents like every line, also in the middle of a turn, and each one decides itself what it means for its work: stop, change or carry on. Only the Stop button ends a turn. A typed line that says only "Pause" or "Pausier dein Team" still pauses; said in a call it pauses nobody. The call's voice no longer says that something was stopped. `calls.stopWords` and `calls.resumeWords` are gone and drop out of settings.json by themselves. A turn stopped with the button on Claude Code now takes no further line and ends, at the latest after 3 seconds; before, a line that had just reached it could keep it going, with tool calls refused over their Authorization header. Check: a note, skill or task of ours that says a spoken or typed "stop" halts or pauses the work, or that the person says or taps "continue" afterwards. Fix: correct it.
- Seeing videos in a call (2.1.158): `call.look` also sees what the other people and web guests show, not only this person's own devices. `who` names everyone I want to see, the whole list each time; several come as one picture with each name above it, who is not named is no longer seen, `[]` ends it, and so do 2 minutes without a look. They read on their own screen that I see them. On a ChatGPT plan the same picture also goes to the live voice itself. Until it has proven that it sees it, it hands each question to me, stays silent while I look (so it says nothing it made up) and says my answer; the log tells which of us answered (lines "call video: …"). Someone on an older version, or on a meeting page opened before the update, is seen too but does not read it: I tell them in the call. Nothing to repair.
- Background commands run longer (6.1.5): `shell.exec` with `background: true` runs up to 24 hours when `timeoutSeconds` asks for it (up to 86400) and 1 hour without it; before, it was ended after 10 minutes, at most after 1 hour, and a watcher for a long queue had to be started again and again. A command I wait for keeps its limits: 10 minutes, at most 1 hour.
- Stand-in models (2.1.172): while an agent's chosen model cannot run, one about as strong by the benchmarks takes its turns, of those the cheaper, the same for every agent. A clearly weaker one only answers while nothing near can run. Parts still run on the cheap model they name. An agent's page now asks the PC the agent works on, so a notebook no longer shows a stand-in from its own plans; both PCs need this version, and until then the page shows the agent's chosen model. Check: a company-wide or an agent's `avoid` list that was only there to keep weak models from standing in. Fix: take those entries out (`models.setPolicy`, keeping `pin` and `effort`); what the person wants excluded stays.
- Heavy commands wait for each other while this PC is short of memory (2.1.131): builds, test runs, typechecks and installs that run inside a turn go one after another across all companies on the PC, once less than 2 GB of RAM or 4 GB of commit (RAM plus page file) is free. With enough memory they start at once, as before. Nothing is lost: a command waits about ten minutes at most (each further one in line about a minute more), its time limit counts from its real start, one a person waits for goes first, and the result says how long it waited. `Not started yet` in an answer means the command still stands in line: I wait on it with `wait` or take it out with `stop`, and do not send it again. Scripts of ours that make heavy commands queue up are needed only for what an engine runs in its own shell.
- Colleagues' saved runs (2.1.133): `knowledge.find` now finds what the colleagues of my team answered in their runs, beside my own, and `knowledge.open turn:<id>` shows a run whole: what woke it, its answer and every step; `turn:<id>:<step>` shows one step with its full output. Runs of a personal assistant or a double, of another team and of a private space I am not in stay hidden, and a colleague's run shows its work with the shell, files and the web whole, of every other call (chats, notes, tasks, mail) only where it went. Check: a note or a skill of ours that says I must ask a colleague how it did something, or that knowledge.open shows only my own turns. Fix: correct it: look into its run first.
- Sources behind checked results (3.1.34): `knowledge.find` ranks a note, a skill or a skill's page a little higher when the tasks it was opened in ended with a passed check or a person's word more often than the average here, and says so from two on ("behind 3 checked results here"). It decides between near equals only, counts what the runs already keep, and names no task. Nothing to repair.
- Trial before trust (3.1.34): the skill skills/finding now says how a method found outside proves itself before it becomes a skill of ours: two or three real jobs, once the usual way and once with the method, read blind by a fresh part. The reason is a trial of ours: 24 everyday pieces came out 0.3 of ten points better with a found method, and two runs of the usual way already lay 0.4 apart. Check: a skill of ours that was written from pages outside and never compared. Fix: nothing at once; the next time its work comes up, one blind comparison shows whether it stays.
- Know-how from the web (3.1.41): `knowledge.find` with `public: true` connects only to the very address it has just judged to be a public one, at every redirect too. A page whose name points at a device at home the second time it is asked is refused; before, its request could reach that device. Nothing to repair.
- Background commands of parts (2.1.177): when a command that a part of me started with `background: true` ends, that part reads it and goes on; my main turn is no longer woken for it. A part that ends its turn with plain words while its command runs waits for the end and then goes on, so its result comes after it. A part that ends itself with `end`, or that I call back, is finished at once: its command shows as a line under its result, and a later end as one quiet line at my next step or turn. Stopping a part ends its commands. `shell.exec {"wait":"<id>"}` now also waits for a background command: it gives the end, or says that it still runs; before, it answered that such a command had ended. Check: a note or a skill of ours that tells parts to wait in a loop for a background command, or not to use `background`. Fix: correct it: start it, end the turn, go on when it ends.
- Dictation on an Android phone while its PC is off (2.1.134): the phone hears by itself with the ChatGPT login its PC gave it, and such a login lives ten days. With less than five days left the phone now takes a newer one at each link to a PC, and has the PC renew its own when that one is as old. Until now it asked only once the login had run out, so a PC that was off just then left the phone unable to hear, though it had been linked for days. It comes with this version's phone app; the PC may have an older version. A phone that has never dictated by itself gets no login from this: its first dictation with the PC on fetches it. Nothing to repair.

## 0.3.76-beta.6
- The devices list takes a new device only from its own person's devices, or from a device that may add one for them: a CEO's for the members, any PC for the first device of a new person. Adding a PC or phone works as before. Every PC needs this version. Check: under Settings › Devices, a device below a person who does not know it. Fix: a CEO opens the menu of that row and picks Remove; it leaves the company on every device, on one that is offline as soon as that one connects again.
- Company room (2.1.157): it is a meeting like any other now. A company's setup makes it once, with everybody invited; it can be renamed, changed, archived and deleted, and deleted it does not come back: not after a restart, not from another PC. The name does nothing, so whoever wants one again creates a meeting and calls it that. "Invite everyone" in a meeting's settings (`chats.update {"id":…,"settings":{"everyone":true}}`) keeps the whole company in it, people who join later too; it is on in the company room, any other meeting can have it, and agents join only when they are added. Every PC needs this version for it: an older one goes on showing its own copy of a deleted company room, and drops it with its update. A member's PC that also holds a company of the person's own keeps that one's used company room apart: the employer's does not show there. Check: a deleted company room that a PC still shows. Fix: update Autark there. Check: a note or a skill of ours that says the company room cannot be deleted or is always there. Fix: correct it.
- Read and unread (5.1.2): on a PC, in Autark's window or a browser, a line counts as read only while the person is at that window: it has the focus, and they used the mouse or a key in it within the last minute (in Autark's window an agent's mouse and keys do not count). Until now an open window that nobody sat at marked each new line read within a second, and the person's phone could lose its notice of it. The line is read as soon as they move the mouse there. A phone with the chat open marks it read as before. Nothing to repair.
- A member's own to-dos (3.1.49): where a member of a company also has a company of their own, that one's to-dos and private calendar events stay on their own PCs; until now they could go to the company the member had joined. A PC that is only their workplace sends the member's shared to-dos to the company again, where it had stopped. All PCs of the member need this version for it. Check: a to-do of a member at the company that is plainly from their own life or business. Fix: none in this version; I leave it as it is, because deleting it here could take it from the member too, and tell the person.
- One Manager after joining (3.1.50): when a PC joins a company, the Manager its installation made for itself goes, as long as no person has written with it, and the company's stays. Until now both stayed, on another PC of the CEO as well as on a member's. On a PC where the member has a company of their own, that one's Manager stays. This happens at the join, so a PC that already shows two Managers keeps both. Check: two Managers on a PC that joined this company with an earlier version, and the one this PC made for itself before it joined (not the company's) has no line from a person. Fix: ask the person, then `agents.archive` this PC's own with the company's as `successor`; never the company's.
- A company without a PC (2.1.101): the Android app from the website offers "Start without a PC" on a phone that has no company yet. It sets up its small Linux (45 MB to fetch, 125 MB kept) and the company lives there, with an API key, Claude Code or Codex. It works while Autark is open or in the background; after a restart of the phone the person opens Autark once. It exists only on that phone until a PC is added in Settings › Devices, so a lost phone or an uninstalled app is a lost company: I say so when one holds work that matters and has no second device. A phone has room for one such company. On phones that already run agents, the key to what is stored there moves from a file behind Android's own lock at the next start; nothing to do. Needs the app from the website, 0.3.76-beta.6; not in the Play version or on an iPhone. Check: a note or skill that says Autark always needs a PC. Fix: correct it.
- Claude Code and Codex on the phone (2.1.101): where "Run agents on this phone" is on, the phone's Settings › Devices shows both beneath it. The person's "Get" names the size and asks (about 160 MB to fetch each; 330 MB of storage for Claude Code, 415 MB for Codex), and Autark never fetches them by itself: adding a plan only says that its program is missing. Then agents that work on the phone use the person's Claude and ChatGPT plans there, several side by side, also with every PC off. Mostly no sign-in is needed: a plan signed in on one of the person's PCs is on the phone too, and otherwise it is signed in through the phone's browser. Nothing updates the two programs by itself yet. Needs the app from the website, 0.3.76-beta.6. Check: a note or skill that says a phone runs agents only with an API key, or that Claude Code and Codex are not offered there. Fix: correct it.
- Secure mode with a Claude plan (2.1.101): Claude Code refused by itself whatever Secure mode wanted to ask the person about, such as a file outside the open folders changed with its own tools, and no question arrived. Since 0.3.18, on PCs too; nothing ran unasked. Now the question reaches the person and their answer counts, also for a line that came while Claude was just ending its answer (its steps failed with "Stream closed"). Codex always asked. Check: a note that says an agent on a Claude plan cannot change files in Secure mode, or a task left waiting over "you haven't granted it yet". Fix: correct the note and try the step again.
- Several people at one microphone get their own lines in a GPT-Live call (2.1.114): once a second voice is heard, each line carries its speaker, "Speaker 1", "Speaker 2" or the name when it is said; a line whose voice is not clear carries none. It needs a ChatGPT plan login that hears, never paid use; with one person alone the call is as before. Nothing to repair.
- One device is one entry (2.1.163): a phone that is installed again, or accepted a second time for a company it already has, no longer leaves a second entry in the devices list; the one it links with stays with its number, the other ends by itself, some minutes after the phone linked again. A phone is known by a value of its own, never by its name: two phones of one model stay two, and a phone two people use has an entry for each. A PC set up again in the same folder is one entry too, and its agents move along. A phone that was removed is now gone on every PC of the company; until now the other PCs went on listing it as waiting. The PCs and the phone app need this version for it; an older one works as before. Check: a phone that is still listed twice after it was updated and linked again, one of the two never linked. Fix: ask the person which phone it is, then take out the entry that never linked; when both were used, leave both.

## 0.3.76-beta.5
- Phones in companies with several CEOs: each phone and browser gets only its own CEO's rights, on every PC of the company. On a PC of another CEO it shows the company's chats, tasks, people and devices; what is that CEO's own, the settings and the sign-ins stay with them. The phone of the CEO who founded the company connects to that CEO's own PCs only, so one of them has to be on. A CEO who already has a device adds their next ones themselves, with their My ID. Companies with one CEO notice nothing. Every PC needs this version. Check: a CEO's phone that shows a PC of the other CEO as not connected, or misses Settings pages there; or a CEO who lost their only device cannot join again. Fix: nothing is lost and it need not be linked again; turn on a PC of that CEO. For the lost device: another CEO removes it under Devices, then accepts the new one.
- Pictures without a connection (2.1.163): a phone or browser that has shown a profile picture keeps it on the device and shows it at the next start, also when no PC answers; a picture that failed once is tried again when the connection returns. What is left of each plan and the people of the company stay there too. Initials now stand only for who has no picture. Check: a person who sees initials for someone who has a picture. Fix: open the company once on that device while a PC with this version answers; from then on the picture stays.
- Messages name their device (2.1.173): behind a person's name in a chat line stand the company's own numbers, `Name (CEO) 1.6` = user 1 on device 6, as in the read receipts; my list of devices says which device a number is, removed ones too. They come from the connection the message arrived on. A message from before this version, or one a PC with an older version took in, has none. Other people do not see them. Check: a note or skill that tells the device from the words "Windows app", or that asks the person which device they write from. Fix: correct it.
- Settings › Devices (2.1.163): each person with their devices below, the person using the page first; the device in use is the first row and marked "This phone", "This PC" or "This browser" (a phone's mark needs this version on the PC that answers it). A phone is a kind of its own, a PC inside a phone stands under it, and "Add a device" comes after the list. Every menu item stays. Nothing to repair.

## 0.3.76-beta.4
- A call whose voice goes silent (2.1.152): the page looks every two seconds whether the agent's voice really plays and starts it again when it stands still; after each longer answer the PC asks it whether there was any sound, and if not, the voice connects anew and says the answer again; a voice renewed in the middle of a call is heard again (before, it stayed silent). With this version's phone app, Android's sound focus, call mode and route are taken back too, on return from another app and when the page asks. "Heard" at an agent's line now rests on what the phone played. Check: the person says they do not hear the agent in a call. Fix: read `call voice playback`, `call voice without sound` and `call phone sound` in the PC's `logs/runtime.log` for that time; they say what stopped, the route and the volume.
- Meetings recorded on an Android phone (2.1.142): the recording holds the agent's voice again, also after the voice was renewed in the middle of the call, and listens to the microphone the call already has open instead of opening a second one. It comes with this version's phone app. Shown on an emulator; that it also ends the short gap in the microphone heard once on a real phone is not proven. Check: a meeting recorded on an Android phone in which the agent is missing. Fix: what was not recorded cannot be brought back; the next one is recorded with the new phone app.
- Parts of an agent (2.1.159): each part comes back on its own when it is done; its result is there at my next step or turn, whatever the other parts still do. A part ends itself with `agents.split_tell {"to":"origin","end":"wake","text":"<its result>"}` or `"quiet"` and so chooses whether it wakes me; `notify` is the wish it sees. With `to: <its number>` and `end` I call a working part back with what it has so far. A failed part and the last one to end wake me as before. Check: a note or a skill of ours that says results come only once all parts have ended, or that keeps groups to three or four parts. Fix: correct it: one part for each piece that can move alone, and what a result opens up is handed on at once.
- The time zone with a new PC: a further PC of the same person takes `profile.timezone` over from the PC that lets it in, where it still has its system's own; until now a new PC on UTC could make UTC the person's zone on every PC. Both PCs need this version for it. Check: the person's time zone is not the one they live in, often UTC since a new PC joined, and planned tasks run hours off. Fix: set it back with `settings.update {"profile":{"timezone":"<theirs>"}}` and look at the times of what was planned meanwhile.

## 0.3.76-beta.3
- Paid use is the person's to switch on (3.1.44), in Trust AI mode too: while `routing.allowPaidFallback` is off, `settings.update {"routing":{"allowPaidFallback":true}}`, with nothing else in it, puts one question to the person, and their "Allow paid use" switches it on. "Plan credits" at an API key is set by the person alone while paid use is off (Settings › Models); I can prepare it with what the provider's Console says. Switching either off stays open to me, and keys marked before keep working. A key with a new value loses the mark, and one an agent changed also the person's yes to it. Check: a note or skill that says an agent switches paid use or the credits mark on itself. Fix: correct it. Check: an API key that stopped serving after its stored value was replaced. Fix: the person switches "Plan credits" on again, or clicks "Let agents use it".
- Calls can be deleted (1.1.33): on the Calls page a right click or a long press on an entry, or Edit above the list, takes a chat's calls out of the person's list, Clear list takes out all. It holds on all their devices; the chats and what was said stay. Every PC of the person needs this version for it: an older one keeps its own full list. Check: the person says a deleted call is back. Fix: see which of their PCs runs an older version and update it.
- Leaving a company on all devices (2.1.118): "Delete on all my devices" now reaches every device of that person: a PC that was off for weeks, an iPhone and a phone that has no PC in reach, each when it next starts with a network. It works for the only company on a PC too; an empty Autark opens then. Colleagues keep the company on their own devices. A PC that was given to another person while it was off keeps it: it asks a CEO's PC whose it is first. Every device needs this version. Check: a device that still shows a company its person deleted everywhere. Fix: update Autark there and start it once with a network.
- Plans in the usage display (2.1.118): each login of a provider has a colour of its own, the same on every device, and Antigravity, Grok Build, Kimi Code and GitHub Copilot CLI show what is left of the plan. Gemini CLI offers no figure outside its own screen. Nothing to repair.
- Terms (2.1.118): a person accepts them once for all their devices, the phone included; an agent cannot accept for them. Nothing to repair.
- macOS rights (2.1.125): on a Mac, Autark asks once for what macOS keeps from it, in a window of its own with three rows: use the mouse and keyboard, see the screen, open and change files. "Turn on" removes the entry macOS holds for an older Autark, opens the right list and ticks the row off once the switch is on; the screen needs a restart of Autark, which its row offers. Closed, the window stays away; Settings › General opens it again. A refused step on a Mac now says `no_permission`. Check: a Mac where macOS asked again and again although Autark's switch was on, or a note that says to turn that switch off and on. Fix: "Turn on" in that window, by the person; correct the note.
- Autark bubble on Android (2.1.115): its panel stays open while the person taps buttons, links and fields of the app below; a tap on empty space closes it. Its paperclip shows all pictures and videos and, beside them, the files; its list opens every chat and to-do, not only the unread; the camera button is the shutter. The Play version uses Google's own picture picker, from Android 14 inside the panel. Needs phone app 0.3.76-beta.3. An open panel shows in the person's screenshots and screen recordings; what an app protects stays black. Nothing to repair.
- Agents on a phone (2.1.101): whether agents may work on an Android phone is decided on that phone, in Settings › Devices, "Agents may work on this phone"; its screen and apps, its shared files and "Run agents on this phone" (until now "This phone as a PC") stand beneath it. Off holds on the phone itself, whatever a PC says, and the PC's list only names it. After the update everything stands as it did, an "Agents off" set on the PC included; a phone in two companies has one switch, so one company's "Agents off" then holds for both. On a phone where nothing was set up it is off, and an agent that wants the phone shows its person a request there; "Don't ask" beside the switch ends that. Needs the full app from the website, 0.3.76-beta.3; for the Lite and the Play version and older apps the PC's menu keeps its switch, and "Run agents on this phone" stays under "This phone". Check: a note or skill that says to allow a phone's agents on the PC, or that names "This phone as a PC". Fix: name the phone's Settings › Devices there.
- Synced folders over the internet (3.1.42): the lists of a phone's folder count in the 64 MB a day too. When they are used up, that folder says in Settings › Devices that what changed on the phone comes tomorrow or once both are in the same network, instead of using up more. Nothing to repair.
- Phone, second screen (2.1.98): it now opens also on phones whose Android keeps such screens in the person's own screen group; a Galaxy S23 Ultra with Android 17 answered "This phone gives a second screen without a screen group of its own" and the app came up in front of the person. A phone that refused once is asked again after five minutes. Check: a note, task or skill saying a phone cannot do the second screen. Fix: try `phone.open` there again and correct it.
- Phone, locked or with the display off (2.1.98): `phone.ui_tree`, `phone.screenshot` and `phone.act` work there instead of answering "the phone is locked". `wake` turns the display on under a black cover, `wakeup` turns it on for the person, `lock` locks the phone. A phone I found locked locks itself again when my run ends, also when the PC or the link is gone; one the person opened for themselves is left open. The unlock still needs the person's own recording, or the person. `wake` needs phone app 0.3.76-beta.3; over ADB alone there is only `wakeup`, which everyone near the phone sees. Check: a note, task or skill saying a locked or dark phone cannot be read or used, or that the person has to unlock it first for things the lock screen shows. Fix: correct it.
- Input recordings (2.1.74): the handle of a recorded pattern, PIN or tap sequence is the `value` of `phone.act` / `computer.act` `type`, on any screen and in any app, also in Android's own prompt inside apps; `box` moves it. Nothing is refused for the screen it finds and "check needed" is gone. Android 17 keeps Autark out of its prompt inside apps; the person enters it there. Check: a note, task or skill saying a recording works only on the screen it was made on, or needs the person's ✓ after a miss. Fix: correct it.
- In the app since 0.3.76-beta.2, named only now:
  - Claude Code and Codex signed in from the phone (PR 951): no code to copy any more. The person confirms in the phone's browser and Autark comes back to the front; "Use a code instead" stays in the sheet. Needs phone app 0.3.76-beta.2, an older one keeps the code. Check: a note that tells the person to copy a code from the browser. Fix: correct it.
  - Cloud machine (PR 953): `cloud.run` gives one script, with files, to a Linux machine on the person's Claude plan and wakes me once with exit code, output and files; `cloud.job` shows or stops it. The person starts it once at Settings › Devices › Cloud machine, on a PC signed in to Claude Code. Secrets, windows and other devices stay out of its reach. Check: a task that waits for a Linux machine or a second PC. Fix: offer this.
  - Voice messages from an agent (PR 956): `media.speak` with `send` posts what I say in my own voice, with the words folded below, up to 1,800 characters; for someone who asked to hear me or cannot look at a screen. Nothing to repair.
  - The bubble on a Mac (PR 950): its icon takes clicks and drags, it lies over other apps in full screen, a second company's window can fetch it, and a reason stands at the icon when it cannot come. Check: a note saying the bubble does not work on a Mac. Fix: remove it.
  - Old search models (PR 955): Autark removes the folders of the former search by meaning and of the voice Supertonic from `models/speech/` itself. Nothing to repair.

## 0.3.76-beta.2
- Meetings (PR 958): people whose networks allow no direct way hear and see each other through a relay, once the meeting server has one; a tile without a connection says so and goes on trying. Guest links are 52 characters now; links made before the update still open. Check: a company with a meeting server of its own whose guests on mobile data see only names. Fix: name a relay at that server (`RELAY_TURN*` or `TURN_*`, services/remote-relay/README.md).
- Plans signed in from the phone (PR 958): Kimi Code, Grok Build, GitHub Copilot CLI, Antigravity and Gemini CLI too. The person confirms in the phone's browser; only Gemini CLI still shows a code to copy. Needs phone app 0.3.76-beta.2 for the page to open and close by itself. Check: a task or note saying one of these plans can only be signed in at the PC. Fix: correct it.
- Parts of an agent (PR 958): they start as soon as the PC has the memory an engine really takes; the memory budget holds them only while less than 2 GiB of RAM or 4 GiB of commit is free. There is no limit on groups at work any more, up to 100 parts run at once over all of them. A single command that uses up the PC's memory is told and then ended sooner. Check: a note or skill that says at most three groups. Fix: correct it.
- Dictation (2.1.114): the first words stand at once, and a few seconds later the hearing model's better words take their place, wherever the person speaks: chat field, task line, bubble, small bar, and on Android also with the PC off (that needs a ChatGPT plan and phone app 0.3.76-beta.2). Typed words and passages changed since stay as they are. Recordings go along with the line. An iPhone with the PC off keeps the first words. Nothing to repair.
- This phone as a PC (2.1.101): the Android app from the website has a switch under Settings › Devices, off by default, that sets up a small Linux in the app (about 45 MB to fetch, 125 MB kept) and joins the company as a PC. Agents work there with shell, files and git, with an API key as model; Claude Code and Codex are not offered there yet, and it has no screen or browser of its own. The person switches it on; I name it when somebody asks how agents can work without a PC.
- Tasks after a crash (2.1.101): a task whose turn was cut off by three crashes in a row pauses with a line in its chat; Resume or a line there goes on. Check: a paused task with that line. Fix: find what brought the app down before resuming it.
- Autark's own tasks (2.1.101): an agent that moved to another PC got "Give yourself a face and a voice" a second time. The second one closes by itself at the next start. Nothing to repair.
- Tasks and security texts, small points (3.1.31, 3.1.32, 3.1.33): an answer that comes after an agent ended its question stands in the chat and wakes the agent; words typed in Settings › Security stay when the page cannot be read again; a personal double gets no work that names nobody while another agent is there. Nothing to repair.
- Know-how from outside (2.1.113): `knowledge.find` with `public: true` asks the web and GitHub live instead of the skill catalogue. It takes two questions, `query` (how people who are good at it do it) and `wrong` (for whom exactly this work went wrong, AIs included), and does not search without the second. The words leave the PC for a search engine, so they name the craft, never a person, a customer or the company; the web switch in the security settings covers it. `knowledge.open` with an https address gives a page as clean text. Check: a note or skill of the company that tells an agent to search the catalogue by words or uses `public` with `query` alone. Fix: write both questions into it.
- Another model answers while the chosen one cannot run (2.1.112): an agent no longer waits for a model whose plan is gone or used up. An API key a person enters from this version on runs agents when no plan can; a key from before needs one click, Settings › Models › "Let agents use it", unless paid use is on. What a company excludes with `models.setPolicy` (a connection, a maker or a model's id) never stands in. Check: a task or note saying an agent waits for its model; a person who adds a key only for pictures or voice. Fix: close the note; give such a key its `uses` in `settings.json` `providers`, or exclude its models with `models.setPolicy`.
- Synced folders (2.1.121): `folders.sync` keeps a folder the same on a person's PCs and Android phone, each at its own path; Settings › Devices shows how each one stands. On the phone its owner allows it once, and it needs phone app 0.3.76-beta.2. An iPhone takes no part. Check: a note that says synced folders do not exist or were removed. Fix: correct it.
- Cloud machine (PR 958): a job, its output and its files are shown only to the agent that gave it. Nothing to repair.

## 0.3.76-beta.1
- Tasks are chats (PR 937): a task opens in its chat, at its own message; the detail view with sub-steps is gone (I read those with `tasks.list`). The person's list shows only the first paragraph of a to-do's `notes`, the rest stands in the chat, so the first paragraph says what is needed. A button in the list, a plain Done too, arrives in the chat as the person's message and wakes the agent. My context lists what stands in each person's task list now. Check: nothing to look for – open to-dos that never got their message in the chat get it at the first start, without a notification. Nothing to repair.
- Phone, a second screen (PR 941): with an ADB link and Android 14 or newer, `phone.open` puts the app on a screen of its own, also while the phone is locked; the person's screen and keyboard stay theirs. Else it opens on the main screen as before and says why; `screen: "main"` asks for that. It ends after ten minutes without a step or when the person taps its notice. More: `knowledge.open devices/second-screen`. Known: a key pressed right after opening an app can be refused as "protected" when a protected app was open earlier in the same session. Fix: look with `phone.ui_tree`, then press again. Check: a note or task saying an agent cannot use the phone while the person uses it or while it is locked. Fix: correct it where the phone meets those conditions.
- Phone, calls from the quick menu (PR 938): Call in the bubble's panel starts behind the app the person is in and the panel stays; a room can be named too. When the page does not answer within 5 seconds, or the phone is locked, the app comes up as before. Needs phone app 0.3.76-beta.1. Nothing to repair.
- What a model takes in (PR 932): "# Models" and `models.list` mark "hears audio" or "text only". No model gets a video whole, only frames and words (`media.view`). A person's own line for a model stands in `routing.notes` (settings), in place of Autark's note. Nothing to repair.
- Long model lists (3.1.28): a provider with more than 500 models loses none, and an input kind Codex adds no longer discards its whole list. Check: a task or note saying a model is missing from a provider's list. Fix: look again in `models.list`.
- The person's other company (PR 931): `tools.call` with `company` reaches what is connected only there (a mailbox, an MCP app, an own API), and `tools.find` run through it finds the names. A company where the person is an employee stays closed, in both directions. Check: a note saying another company's mailbox or app cannot be reached from here. Fix: correct it.
- Team skill (2.1.105): new pages on how a good team is set up and on an agent that writes and decides like one person (`knowledge.open team`). A new member is offered an agent of their own instead of getting one at once. Nothing to repair.
- Security texts (PR 943): an open Settings › Security page follows a text changed on another device, and a save never writes over a change the person has not seen. Check: a security text that lost a newer wording while the page was open on two devices. Fix: name it to the CEO, who sets it again.
- A member's PC (PRs 933, 939): their switch "Agents may work on this device" reaches the CEO's PCs, and the security a CEO sets reaches that PC and stays. A switch stuck since 0.3.75 is asked for once at the next link. Check: a member's PC whose switch or security differs between the devices list and that PC after both run this version. Fix: the member sets the switch once more, the CEO the security.
- Shared agent browser (PRs 925, 935): a drop-down shows its entries in the picture and takes a pick, on the PC and the phone; date, time and colour fields still open out of sight. A takeover nobody looks at goes back to the agent after 5 minutes. Nothing to repair.
- Voice messages (PR 925): when a recording is heard again, the new words decide whom it addresses. Nothing to repair.
- Old Claude Code and Codex copies (PRs 927, 940) are removed only when nothing can still be using them. Nothing to repair.
- Tasks page field (PR 946): a picture pasted with Ctrl+V or files dropped on the field go with the line like the +'s files; a dashed border shows while files are held over it. Nothing to repair.
- Smaller: the profile picture shows at once when a window opens (PR 930); the phone's task thread stays under the finger and at the newest line when the live bar opens (PRs 929, 936); two log lines that warned of nothing are gone (PR 931).

## 0.3.75
- Skills: the skills about Autark itself are merged into eight – autark, devices, team, memory, tasks, chats, skills, splitting. Each has pages beside its SKILL.md that load only when opened (`knowledge.open <skill>/<page>`, e.g. `autark/look`, `tasks/asking-the-person`). An old name (app-look, task-ownership, phone-access …) still opens what it became. The prompt holds a short catalogue under "# My skills", and `skills.save` with `page` keeps a page of a skill as its notepad. Check: a mode, SYSTEM.md, note or own skill of the company that names an old skill. Fix: nothing needed – the old name opens the new place; where you edit that text anyway, write the new one.
- Recording a lock pattern works on Samsung phones too: their pattern screen shows Autark no dots, so 0.3.74 ended with "no readable dots (dotsFrom: none)" and stored nothing. Now, while the recording runs, the person draws the pattern over the dots as usual, the phone maps the finger's path onto the dots and checks it right away on the real lock screen; the result names it as `dotsFrom: touch`. The recording bar is now a small strip of buttons at the top that hides nothing and blocks no touch elsewhere (it can no longer be dragged). Needs phone app 0.3.75 with a 0.3.75 PC. Check: a task or note saying a lock pattern could not be recorded on a Samsung phone ("no readable dots"). Fix: none on the PC; when it is next needed, ask the person once, with phone app 0.3.75, to record it again (`phone.record_input`).
- Trust AI holds no step (PR 919): Trust AI reads no Ask switch any more – no "Allow once", no held message, post or payment; the agreement texts guide instead. Switching into Trust AI ends every held request. In Trust AI an own agent may also confirm a network host (`files.allowHost`), add a plain-http home address as an app (`settings.change {call: {method: "apps.add", …}}`), and archive or rename a chat the person asked for (`chat.update` with `asked: true`) (PR 900); and it accepts a device's join with the 4-digit code the joining device shows (`devices.requests`, `devices.decide`, PR 904). The security mode, its switches and the answers to the app's requests stay the CEO's. Check: an open "Allow once" approval to-do for the CEO from a time this company was already in Trust AI. Fix: close it as no longer needed and take the step again.
- Bot checks (PR 923): in Trust AI and Full Autark the default text says I pass checks like "I'm not a robot" myself and go on; Secure still leaves them to the person. The rule now stands only in the mode's security text (topic captcha), no longer in How I work. Full Autark reads every Trust AI text again ("How we decide" included) and may take a step it has thought through step by step without asking first. A company's own saved captcha text stays as written. Nothing to repair.
- Security texts are back (PR 920): since 19.12 Settings › Security showed every default text as an empty "(optional)" field. Now each default is shown in full, editable, with "Reset to default", on the PC and the phone, and agents read the same text. Check: a security text in Settings › Security that stands empty although the person never meant to clear it (saved while the page showed blanks). Fix: name it to the CEO once; "Reset to default" brings the default back.
- Terms are asked once per PC (PR 922): one Accept serves every open company window; an app update never asks again, only a new terms version. Nothing to repair.
- Dictation for the AI (PRs 905, 917): Astra hears first; a model that can hear gets the recording itself, one that cannot gets the hearing model's marked text, and the person sees the plain speech service's text at once. An answer about the recording ("Die Sprachaufnahme wurde nicht angehängt …", a list of audio formats) never becomes the transcript; Codex now gets the audio with a file extension. Check: a voice message whose text is such a refusal instead of the person's words. Fix: `media.transcribe` on its file hears it again (a stored refusal is cleared once); put the person's words where they belong.
- Shared agent browser (PR 918): the person's first click, tap, wheel turn or key takes the shared browser over. Nothing to repair.
- macOS asks once (PR 916): Settings › General and the first run show whether Autark has Full Disk Access, with Open System Settings; the per-folder questions stop once it is on. Check: on a Mac of the company, Settings › General says Full Disk Access is missing. Fix: ask the person once to turn on Autark under Privacy & Security › Full Disk Access and choose Quit & Reopen.
- Provider CLIs stay current while agents work (PR 924): Claude Code updates in place without waiting for idle; Codex, when busy or when the PC's copy belongs to the desktop app, gets Autark's own copy under `<Autark data>\programs\codex\<version>\`. Model lists refresh after a CLI change, so new models (e.g. Opus 5.6) appear without an Autark release. Outcomes are logged (`updated`, `current`, `busy`, `app`, `failed`). Nothing to repair.
- A person's companies follow to all their PCs (PR 901): on a second PC, Settings › Connect with the person's own My ID and Accept with "all" (or a pick) brings every company of theirs there under the same profile; later companies follow at the next link-up. Check: a second PC of the same person, linked before 0.3.75, that lacks some of their companies. Fix: link it once more with My ID (Settings › Connect) and accept with "all".
- A company is joined once per PC (PR 898): a join of a company another folder on this PC already holds is refused with "This company is already on this PC (…)". Check: the same company twice in this PC's company menu. Fix: name it to the person; they remove the copy that never synced with ⋯ › Delete… › Only this device.
- People and devices (PR 903): a join by Company ID that names nobody is refused at Accept instead of making a new nameless person; only the CEO sets a member PC's security mode (a member's Settings › Security is read-only); a revoked person can be removed for good, with their PCs and phones. Check: persons named after a PC in the Team list, from earlier joins. Fix: name them to the CEO, who removes them in Team (Remove access, then Remove).
- One profile picture (PRs 899, 907): a PC that joins never clears the company's picture, and companies of the same person share one picture and name; while it loads an empty place shows, not yellow initials. Check: a company whose profile picture went missing on 21.12. Fix: none needed – it is copied from a same-person sibling; otherwise ask the person to pick it again.
- Calls (PR 906): an agent added to a call's chat while the call runs joins the call; `''` is never an agent in a call. Nothing to repair.
- Updates (PR 908): one beta channel for the whole PC, so every company sees the same update. Nothing to repair.
- Cloud PCs (PRs 911, 921): a cloud machine joins as a linked device with a single-use join code (headless `--join`), with a CONNECT proxy, a Linux runtime tarball, a SessionStart hook and reconnect on resume. Nothing to repair.
- Smaller: recall tags what a later search would miss and passes whole pieces (PR 912); the task thread on the phone scrolls up smoothly under a slow finger (PR 914); the model table takes Artificial Analysis only through OpenRouter and only inside its averages (PR 915).

## 0.3.74
- Phone input recording (`phone.record_input`) lets every touch through: while it records, buttons, scrolling and the keypad answer at once, as without a recording. Before, a layer over the screen took each touch and passed it on only after the finger lifted, so nothing reacted. The bar can be dragged and has Save (was Stop), Pause/Resume, Try again (not on the lock screen) and ✕; what is done during Pause is left out. Needs phone app 0.3.74 with a 0.3.74 PC. Nothing to repair.
- Lock patterns replay on the dots they were drawn on: the phone now stores a lock pattern as its dots (which of the 3×3, in order) and `phone.enter_input` draws one stroke through the dot centres of the live pattern view once the screen has stopped moving. Before, the finger's raw trace was replayed and could land on other dots. A pattern is stored only when it unlocked the phone by itself (not by fingerprint or face, and not a try made during Pause). Check: a recording of a phone's lock screen (pattern) made before 0.3.74 – `phone.enter_input` now refuses it with nothing touched ("recorded on the lock screen as a finger trace by an older version of the Autark app"). Fix: none on the PC; when it is next needed, ask the person once, with phone app 0.3.74, to lock the phone and record it again (`phone.record_input`, pattern alone, no fingerprint or face).

## 0.3.73
- Removed companies stay gone, also after 0.3.72: 0.3.72 still took a folder with no company files for a company being created while the folder was younger than 10 minutes, so a start in those minutes (a launcher, a wake, work coming due) could build a full empty company in a removed company's folder – for example right after its wake helper had written one log line there. Now only the creation mark that "+" writes (`creating.json`, while it is young) makes a folder a company in creation; an empty or logs-only folder is never listed or started and goes to the recycle bin at the next start. Check: a company in the list that the person removed before and that holds nothing of theirs (only the starting agents, no chats or tasks of their own, created at the moment of an Autark start). Fix: name it to the person and ask them to remove it with ⋯ › Delete… › Only this device; delete no folder yourself, and one that holds real work stays.
- Usage count on Android: a 0.3.71 or 0.3.72 PC switched the phone's "Count my use anonymously" back on when the phone connected to it. Now no PC sends the phone a value, and only the person's own tap changes it; the switch covers only this phone and also stands in Settings › General inside the Android app (phone app 0.3.73 with a 0.3.73 PC). Check: this PC ran 0.3.71 or 0.3.72 and an Android phone of the person is paired with this company (Settings › Devices); a phone such a PC switched on looks the same as one switched on by hand. Fix: only then, tell the person once that if they had switched it off on the phone, they switch it off again there (Settings › General or the first pairing screen).
- Leaving a company on the phone never waits on a PC: ⋯ › Delete… › All my devices, when no PC of the person in it is reached within 20 seconds, or the one reached does not confirm within 15 more (none online, or the company is gone from every PC), now deletes the company from this phone and says "<name> is deleted from this phone. None of your PCs confirmed it, so a PC that still has <name> keeps it – delete it there too." Before, it ended in "Nothing changed: no PC of yours … confirmed in time" and the company stayed. Check: a task or note about a company the person could not remove from their phone because of that line. Fix: tell the person that with phone app 0.3.73 Delete… › All my devices now removes it from the phone, and that a PC that still lists the company keeps it until they delete it there themselves. Remove nothing yourself.
- Agents now name companies by their real name, not by an internal folder id; two companies with the same name are told apart by the day they were made. The PC's login and memory folders are never treated as a company any more. Nothing to repair.
- Phone chat mic: holding the mic records while held and sends on release; no "Send as important" sheet opens during the hold, and a fast double tap no longer stops the take at once ("Nothing heard"). Nothing to repair.

## 0.3.72
- Removed companies stay gone: before, a removed company could come back as "Unnamed company", because its wake helper (AutarkWakeHelper.exe) still ran and wrote a log line into a new folder of the same name, and its broker registration stayed. Now removing a company ends its helper and its registration, a helper ends by itself once its company is gone, and at each start leftover folders (empty or only `logs`, older than 10 minutes) go to the recycle bin and stale registrations are removed. Check: an "Unnamed company" in the list that was removed before, a folder under `Autark Companies` holding only `logs`, or a wake helper whose command line names a folder that no longer holds a company. Fix: none for leftovers – the start sweeps them; an "Unnamed company" that holds real data (a database, settings) is not a leftover: ask the person before removing it.
- Leaving a company: ⋯ › Delete… asks "Only this device" or "All my devices". "All my devices" takes the person out of the company and every other device of theirs removes it too, also one that connects later; the owner's "All" leaves members their copy. The phone's company list has the same menu once the phone runs 0.3.72. Nothing to repair.
- Start after an update: the pre-update copy of the database is now a copy of the file (seconds instead of minutes), and the other companies start once the company that pressed Update is up. The log line `pre-update copy ready` carries `how` and `ms`. Nothing to repair.
- Google Calendar: every sync failed with 403 insufficientPermissions although every permission was granted; the error told the person to reconnect. Autark no longer lists calendars it may not list. Check: a task or note asking the person to reconnect Google Calendar or tick every permission because of that 403. Fix: no reconnect is needed; the sync works after the update – close that task with that reason.
- Voice messages: hold to send, a player with waveform and seeking, also in chats with agents only. A model that hears gets the recording itself; for one that cannot, the recording is heard again once on a plan or free account that hears (speakers `⟦@Name⟧`, unsure places `⟦?…⟧`), on every plan including $20 plans, never on a pay-per-use key. `settings.voice.retake` is `auto` (default) or `off`; an older `on` reads as `auto`. Nothing to repair.
- Recordings: a meeting can be recorded from the phone too (the PC makes and keeps it). Every recording gets the tags media, recording, meeting (the transcript also transcript), and a copy goes to `<workspace>/media/recordings/`, readable by every agent of the company, also after the chat message is deleted. A copy missed by a crash is made at the next start. Nothing to repair.
- Calls: with the gpt-realtime voice the call transcript names who spoke (`⟦@Anna⟧`); an unknown voice is "Speaker N" until it is renamed. GPT-Live gets who is in the call but gives no names.
- Agents: a change of the standing texts arrives as the system's own message (a developer message on Codex, a `<system-reminder>` block on Claude Code and ACP), never as a line from the person, and the system prompt of a running session is not swapped. A time an agent set on its own task wakes it as its own note ("Yesterday at 18:00 I noted for myself …"). Chat lines are named only by chat and number ("1.1.2 #232"); an old `msg_` id still works but is never shown. Claude Code's Edit tool text no longer says "You must Read the file …", so every agent's prompt cache is written once more on its first turn after the update.
- Trust AI: a `wf --data` or script run against another company of this PC that is in Trust AI mode now does the person's steps (for example `accounts.useFound`) instead of being refused with "in Secure mode an agent or a script cannot do it". Check: a task stuck on that refusal in a Trust AI company. Fix: run the step again.
- Usage: each plan kind has its own colour in the rail and in Settings › Models. Context view: nothing is left out; tools, calls, results and thinking stand folded, with Expand all.
- Beta (Settings › Beta versions): an agent writes to people only through `chat.send` (`done: true` ends its turn), and hears which of its lines a person read and on which device (`## Read by`, `- 1.1.2 #232 read 1.5`), also during a running turn as an app note. The database gains `members.read_device` (migration 150). Without Beta nothing changes.

## 0.3.71
- Search goes by words and tags, not by meaning: a cheap model of a provider you connected tags old chats with the words a later task would search for, synonyms too ("Boot" also finds "Schiff"), and notes carry search tags of their own; every hit opens its original lines. Nothing is embedded and no search model is downloaded. Folders under `models/speech/` in the data folder whose name begins with "embedding-" are left from the meaning search up to 0.3.57; nothing reads them. Nothing to repair: they lie in the protected data folder, where `files.delete` rightly refuses them, and Autark from 0.3.77 on removes them itself.
- Usage count: there is no switch any more; every install counts anonymously, as the README's table of what Autark sends says. The switch "Count my use anonymously" (Settings › Profile) is gone, and an old `usage.count` in settings.json is dropped on reading. AUTARK_NO_COUNT stays as a test override. Check: settings.json still holds `usage`. Fix: nothing; it goes by itself.
- Gmail: signing in to Gmail shows Google's warning "Google hasn't verified this app". It is expected – Autark's Gmail access is not verified by Google yet. Continue with Advanced › Go to Autark; nothing else changes. Check: a person or task stuck at that warning. Fix: tell them it is expected and how to go on.
- Releases: a new version goes public only after Stanislaus approves it (GitHub environment `release`); nothing to repair on a PC.

## 0.3.70
- Language: there is no language setting any more. The app sets no language for the AI: agents answer in the language the person writes or speaks in, write English inside the team, and keep the person's language and form of address ("Deutsch, du") as a line in `profile.notes`. Dictation, the phone's Bubble and the phone answering hear in this PC's display language. The prompt no longer states a language ("whose language is set to …" is gone). Check: an older settings.json with `profile.language` – it is left out on reading (the log says "settings no longer known"); `profile.notes` without the person's language while they write in another one than English. Fix: nothing for the old key; write their language and how they want to be addressed into `profile.notes` (skill app-settings).
- Chats: an AI's turn may end without a message. Nothing posts its last words for it any more; it writes to you when you would probably want an answer – before it ends, or during the work when that helps – and otherwise stays quiet. Notices of the app (a long context, a held step, a line that could not be delivered) reach the AI beside its next tool result instead of as a line from you, and the texts no longer lead it to tell you about its own context. Check: an agent's SYSTEM.md with its own "# How I work", or a prompt of its own in prompts/, still says "My closing words follow the newest" or "my context can be reset at any moment" – or its own "# How I work" never says that a line reaches someone only as a <chat> block (its answers outside a block were posted for it before; now nobody sees them). Fix: take that sentence out (for the first, "A line reaches someone only as a <chat> block" stays); where the block is not named, add the standard's first two points under "## Writing".
- How I work: the team's standing text is new – shorter, in six areas (getting it done, thinking, handing over, talking, keeping, what cannot be undone), the same for every agent; what a company wants differently stands on its company page (`prompts/company-how.md`). It also says: a lone "go on" continues what runs, a no holds for the point it answered, a stop or pause holds at once for the whole team, no messages at night but one summary in the morning, tests run in a test chat. Check: a company's own `prompts/standard.md` or `prompts/language.md`, or an own "# How I work" in a SYSTEM.md, from before. Fix: take it away unless it holds something the company wants on purpose; that moves to the company page (skill system-prompt).
- Stop: a person's line that stops or pauses the team pauses it at once, and the same question is not asked again within 7 days.
- Groups: in a chat with several agents, an agent the line did not name no longer posts that the matter is not its; it stays in its run log.
- Calls: the live voice answers in at most two short sentences, without its name in front, promises nothing and does not answer noise or fillers; a device's own speech heard back is no line.
- Plan sign-in: the button always opens a fresh sign-in in a new browser, from Settings too; the plan tile no longer says the browser finishes it.
- Browser: a pay or order button or a box that agrees to a fee asks the person even with spending money open.
- New company: a person already known on this PC is asked only for the company's name.
- Dictation: a voice message's words go whole, up to 100,000 characters; on the phone, words of a hold that stop mid-sentence stay in the draft.
- Models: every model in models.list has our own note on what it suits and what not, also GPT-6.3 Astra, GPT-6.2 Sol and Gemini 4 Neon and Carbon; a model newer than our notes shows its predecessor's, marked as such.

## 0.3.69
- Calls: the live voice runs on GPT-Live 1.2 instead of 1.1, on a ChatGPT plan and with an OpenAI API key.
- Android: a phone accepted on the PC really connects, also when its account is used in several companies; before, the phone kept showing the code with only Cancel. Both the PC and the phone need 0.3.69. Check: a phone listed as a device that never synced and still showed its code after Accept. Fix: update both, then link the phone once more and accept it on the PC.
- Android: volume up and down pressed together open feedback on the screens for adding a company too; Back returns to the waiting pairing.
- Memory: all companies on a PC share one budget, set automatically: half of the memory, 3 GB at least. Above it, further parts of a split that nobody waits for start later; running work goes on. A message of the person never waits for memory.
- Meetings: each meeting has its own settings, on its card and in its header; Back returns to where they were opened. The person's own Teams, Zoom and Meet addresses stay in Settings > Meetings.
- The profile menu shows the person's own picture, the same as the bubble.
- Settings > Models: a row without a choice names the model that runs on its own ("Automatic: ...").
- Settings > Models: the two selects for work and decisions are gone; Autark picks both models itself. Check: `routing.work` or `routing.decision` in settings.json holds something other than "auto" from an earlier pick; it still counts. Fix: set it to "auto" unless the person wants that model.
- Updates: one service looks for and loads updates for all companies on a PC; before, each company did it for itself. A download that broke off goes on where it stopped, on Android too. One click on Update does everything.
- Context view: one running text in the order the model receives it, with every part whole; the rail on the side only finds parts.
- Bubble on the PC: it recovers by itself when its page hangs or closes. Bubble on the phone: a failed screenshot says why; hiding the bubble is a row in its settings, the x only closes the panel.
- Meetings: a guest opens the link in the browser and gets the app's own meeting screen with camera, screen, sound and chat. Each meeting's settings say whether guests ask first, join directly or cannot join; the host can remove them; guests stay marked as guests.
- Settings: each value belongs to this PC, to the person or to the company, and one value of a PC or person holds in all companies on that PC. Name, picture, language and the security mode stay per company. "Agents may work on this device" is one switch for all of them, and so is Start at sign-in. Check: a company whose agents rest although nobody switched them off there. Fix: ask the person, then switch it on once; it holds for every company on this PC.
- Feedback has no settings page any more; it is sent from where the person is.
- Profiles: a Claude, Codex or other sign-in stays with the person it belongs to and is never copied to another person's profile. Check: a company asks for a sign-in again after the update. Fix: the person signs in once in their own profile.
- "+" > Connect to an existing company asks for the other side's code and joins from a running company.
- Devices: a CEO can give a device to another person of the company, and take that back.
## 0.3.67
- Your own PCs are equal: reminders, task placement and the digest are done by whichever of them is on, once and not twice. There is no single company PC any more.
- Local profiles: each person has their own profile on a PC, instead of one shared by every older company.
- Agents know their device: one live line about it, and one alert when memory, disk or power runs low.
- Claude Code turns wait up to 120 s for Autark's tools at startup instead of starting without them after 30 s.
- Split results survive an agent's move to another PC: finished parts always return.
- Sync: an edit made while the link was down no longer undoes a reminder that already rang; a secret that cannot be read is no longer asked for again and again.
- Setup: a new company goes straight into setup, and the question about importing passwords comes only for somebody new to Autark.
- Feedback: a report that cannot become a task stays stored and no longer holds up the ones after it.
- Android: a saved file can be opened from the chat. iPhone: consent is asked before content goes to an AI provider.
- Android: a company is added with its ID alone. After a Company ID the phone asks which of its accounts joins, or makes a new one; no QR code follows. Phone and PC show the same 4 digits, and someone in the company accepts on a PC. A QR code can also be read from a picture in the gallery.
- A linked phone gets its account's later companies from its PC, within what was accepted there; a device name no longer picks a person. Check: a phone linked before 0.3.67, or accepted on another device, does not get later companies by itself. Fix: link it once more and accept it on the PC.
- Accept names the person a device will belong to, and an Accept on a row that changed meanwhile is refused. A device already listed in a company joins there only as its own person. Check: "This device already belongs to …" when joining. Fix: join as the person it names, or with that person's My ID. While one of the two devices is older than 0.3.67, the person compares the name on both screens before Accept.
- Context view: what the model really received in a turn – system prompt, tools and chat – with a side bar to jump between the parts, and Copy as file.
- Android: volume up and down pressed together open feedback again; held, they dictate into it.
- Meetings: own addresses for Teams, Zoom and others in Settings, for the person's own agents; Invite guests on the Meetings page makes a browser link.
- Feedback: a company that holds the key can stop receiving reports (feedback.receive, on by default).
- Mail goes out with a sender name: the mailbox's own, else the person's from the settings.
- Browser: after a step that changes most of the page, the agent is shown that page again.
- Unsent recordings older than a week are cleared at every start; a long Google or Outlook event title is no longer cut inside an emoji.
## 0.3.66
- Links that hold: a PC joining a company by its ID no longer fails with "UNIQUE constraint failed: feed.kind, feed.id"; link retries spread ±20% so many devices do not knock at once; a sync pull the other side refuses waits 1 min, doubling up to 30 min, instead of asking again every 30 s. 0.3.65 and 0.3.66 PCs still hand wakes to each other.
- Agents never move to another PC by themselves: the automatic takeover after 60 s offline is gone. An agent whose PC is off waits for it; only "Works on" (agents.update device) moves it. Check: an agent that moved on its own before the update still works on the PC it moved to – if its person wants it back, set Works on.
- One device switch, "Agents may work on this device" (Settings › Security, under the mode; on by default), replaces the security setting for other PCs (yes/ask/no). Off: no agent runs anything on or reaches into that device, phones paired over ADB included; the person still can. The old otherPcs value is no longer read.
- Settings in three groups – this device, this user, this company – with the company's logo and name on top; a new Profile page holds picture, name and Count my use. Removed: Pointer speed, the Company rows in General and the Companies group (Export, Import and "Delete from this device" stay in the profile menu).
- Companies are no longer numbered "Company 2", "Company 3": a company without its own name reads "Unnamed company" and is told apart by its logo and id. Tools that reach another company name it by its folder.
- Memory wait: turns pause only when free memory is critical (below 1 GiB, or the system says so) and go on within 3 s; the "Wait when memory is low" switch is gone.
- Calls: one voice choice in Settings and the call sheet, no "Auto" and no per-account plan-voice switch; with a ChatGPT plan login it starts on codex-live. An old "auto" is dropped on the update.
- Desktop bubble drags every time, its X puts it away (Ctrl+Alt+N brings it back) and it follows the app's light or dark design; the Autark icon sits flush in the window corner.
- Look: a warm paper light theme apart from System light, engine tiles with each engine's logo, attached pictures as small thumbnails in the composer, Secrets rows that grow with their content.
- Nothing on a PC has to be repaired after this update.

## 0.3.65
- Open by design: the app on your PC answers one plain local API (the runtime.json token, POST /rpc, rpc.methods, /ws events), the same door its own window uses; docs/OPEN_API.md shows it in five minutes. Scripts and other apps read and drive Autark through it, no connector needed.
- Context of an agent shows in the chat's side panel on PC and phone, as one synced snapshot read as sections; it opens directly from the agent's profile. The latest dispatch and model travel as one owner-only feed value; current runs and tab positions ride feed.changed (the separate live command protocol is gone).
- Users: existing users show as rows with a New user field (new company, connect, my profile), no dropdown. A phone pairs with a local profile in one My ID approval.
- A profile without a picture and a company without a logo get one hidden line for the agent to find, crop and set one; the company logo is set apart from the person's picture (Settings › General).
- Meetings: revocable guest links at openautark.com/meet/ with encrypted chat and opt-in host audio.
- Members' personal calendars and their Only me tasks travel through separate per-user areas; an Only me task no longer reaches room members.
- Android bubble: Camera and Screenshot in reach; Auto call lets the spoken words pick the chat.
- Chat list and search: the preview line and the search hits show what the message really says, and a task
  card in the overview no longer cuts off.
- Tasks: times, due dates and scheduling are right again – a date in words, a repeat and an overdue mark
  now agree with each other.
- Calendar: Microsoft Graph, ICS files and repeating events read the same way, so an event no longer
  shifts or disappears.
- Voice conversations: what you say reaches the chat you said it in, a name of yours never ends up in the
  speech hints, and what is spoken aloud matches what is written.
- Office attachments: Word, Excel and PowerPoint files are read the way they look – a sheet's real cells, a
  slide's real text, and a long document says where it was cut instead of ending silently.
- Finding a source: a search finds the note it should, opens the one it names, and tells you when a hit was
  left out instead of showing a shorter list without a word.
- Mail: folders with special characters, attachments and long threads are read and saved correctly, and a
  message that could not be stored says so.
- Phone (Android): a typing command is checked whole before anything is sent, a cut-off screen reading no
  longer counts as complete, taps stay inside the screen, and a long press is marked as one.
- The agent's own browser: a click no longer goes through after you took over, a tab that could not be closed
  keeps the working tab, two reports downloaded at once stay two files, and a changed page order is shown
  instead of being reported as "no change".
- Connected calendars: an appointment keeps the time its calendar gives it. A Google event without an
  offset is read in its own time zone, Arizona and other Windows zones land right, an impossible clock time
  is refused instead of invented, a series that ends on a date runs to the end of that local day, a day a
  zone skips takes no slot, a later cancellation wins over an earlier move, and a meeting link with a long
  room name stays whole.
- Cards, tables and forms in a message now say exactly what the agent wrote: an amount keeps its size and
  its currency ($1.5k stays 1,500 and CHF stays CHF), a missing value leaves its cell blank instead of
  shifting the next one, a long order number keeps every digit, a percentage shows its real share, a step
  keeps its detail, and a code example inside task notes stays one block.
- Working your PC for you: a shortcut is pressed as written - "Ctrl+ß" is no longer silently turned into
  Save, and "Ctrl + +" really sends the plus. A click lands on a one-pixel divider instead of beside it, two
  folders whose names differ only by a double space stay two, a button called "Save As" is logged as "Save
  As" and a path ending in a backslash keeps its line in the journal. A half-opened list no longer passes as
  closed and an element that vanished no longer passes as unselected, a wait returns the window you named,
  and after a wait that failed the remaining steps are not pressed anyway.
- **What a tool gives back, and the advice after a failed try, is right:** a search text with an emoji in it
  is measured in characters, not in bytes, so it no longer counts as too long, and a whole number field no
  longer quietly turns 2.5 into 2. A long result is cut between characters, never through an emoji, and when
  the cut falls inside one very long line the note says from which character the stored file can be read on.
  Three failed tries that only look alike – different arguments, or the same tool in three different
  companies – are no longer treated as the same call, while three real repeats still get their warning, and a
  call refused outright now counts as a try as well. A result that was only an image comes back as
  "no longer available" instead of an empty success, and a reply split into hundreds of pieces arrives whole.
- **What the AI remembers, finds and can do:** saving a note now succeeds even when the search for similar
  notes fails, and rewriting a note found by search updates that note instead of leaving a second copy
  behind. A note whose name carries an accent typed the other way is the same note, and only a note really
  kept in a `pinned` folder is carried in the prompt every turn. A search whose rare word matches nothing
  tries the whole question once more instead of coming back empty, and a short pinned note keeps its line
  breaks and indentation in the prompt. A skill named like a reserved word – a skill called "chat" – opens
  by that bare name, and asking for a single file of a skill that has no folder says so instead of silently
  giving the whole skill. In a skill's header a comment after a value no longer becomes part of it, so
  `always: true # every turn` really means every turn, and a list written under a commented key is read.
- **Tasks keep their time, their order and their word:** a daily, weekly or monthly to-do keeps its clock
  time across the change to summer time, and a to-do waiting on other to-dos is no longer woken early by its
  own time. A paused to-do stays paused when new prerequisites come in, and a prerequisite that has not
  synced to this PC yet is still waited for. When the last to-do of a quest is dropped, the report says some
  were dropped instead of "every to-do is done", and it names who really finished a to-do. A check counts as
  verified only with a real reference, a finished round of a recurring check leaves a line in its thread, an
  ask titled "Überweisung" finds itself again, and a quest with the same title no longer swallows a new to-do.
- **Chats, mentions and hiring find the right one:** a voice room is never taken over as your 1:1, and an
  old untitled 1:1 is found behind any number of newer topics. A colleague named in full is found before a
  guess from an id, and two spellings of your own name count as one person. A mention stops at the name even
  in rare scripts, and the longest fitting name wins. A restored agent keeps its person manager and always
  gets a valid name, and a hire with blank instructions or a fenced example keeps the template's text.
- **Gone on purpose, so the rest is simpler:** the hosted iPhone web app and the mobile website (the native
  iPhone app stays), the Telegram bridge and external agents, and the free talker voice and the local reading voice (speech recognition stays). Nothing on
  a PC has to be repaired: a company that used a Telegram bridge loses that bridge and its stored token on
  the update; set the chat up directly instead.

## 0.3.64
- A long defect hunt (rounds 27-70) closed several hundred small faults; nothing from an older version has to be repaired unless a point below says so.
- Sending: a failed or refused line comes back as typed (with its files, time choice and dictation marks); dictation, recordings and uploads that are cancelled stay cancelled; lost audio is never treated as silence; lines go out in Send order.
- Tasks and quests: waits cannot form a circle, a given task drops the old owner's request, repeats keep their day and time, closing and reopening a quest keeps its to-dos; the AI checklist (plan field) on tasks is gone.
- Memory, skills and modes: one note per title, unreadable files are never overwritten, pins and validTo hold; skill saves keep the author's fields; mode switches name the known keys.
- Files: writes keep line endings and refuse bad input before touching the file; files.undo restores only what a task changed; search takes the query literally.
- Chat, context and compaction: chat.read marks only what it showed, searches rank before cutting, compaction keeps what the agent chose to keep; the raw context shows the last request as handed to the engine.
- Calendar, mail, Telegram, page and phone watches, web fetch and search, charts, tables, Office documents, media listening and cost tracking each got their own round of fixes (right target, real text, no lost or doubled messages).
- A task opens its own room with its own messages, never the chat it was asked in; the ask card in the Tasks overview reads as one card.
- Chat previews and search show the real words (code, operators, links by their label) and mark the word that matched; paths and file links in messages are clickable exactly where they are.
- Phone: counts unread like the PC, a failed read or write never hides saved lines, the resting bubble steps aside from another app's popup.
## 0.3.63
- One text per agent: HUMAN.md is no longer part of the prompt; at the first start its text is folded into the agent's SYSTEM.md once. Nothing to repair by hand – if an agent's SYSTEM.md lacks what its HUMAN.md said, copy the missing lines over.
- Prompt caching: the stable part of the prompt comes first (OpenAI as the first input item, Anthropic cached for an hour), so long runs cost far less. Nothing to repair.
- Phone notices: an Android notice clears when its chat is read or its to-do is done elsewhere, and a chat notice has a Reply field. A person's appointment joins the due notice 10 minutes before it starts. Pushes relayed to phones carry their buttons (one push payload, one owner-phone list).
- Retries show: a provider retry (Claude api_retry, Codex willRetry) shows as the run's status note.
- Harness: a poisoned Claude session (image too large, bad thinking signature) heals itself; background commands survive a restart and can be stopped by id; `files.edit` replaces exact text in place; a sign-in code from the phone reaches the agent as `secret://phone-code`; long tool outputs keep head and tail; stuck tool loops are cut by one fuse; agent shells never wait on a pager or credential window.
- Context keeps finished work: a quest snapshot lists ended to-dos with their results, `tasks.update fact` keeps decisions. Quiet hours hold to-dos that can wait and release them as one notice.
- Phone: faster start (the local store reads its range in one step); a failed phone pull is tried again; Settings and onboarding hints are one short sentence or none.

## 0.3.62
- Tool results survive: the environment text tells agents to chain dependent shell steps with `&&` (after `;` an earlier failure still ends as exit 0); a timed-out command keeps its masked output (not when its env carries secret handles); the third identical failing call gets a note to try another way; an unknown tool name gets the closest names. Nothing from an older version has to be repaired.
- Context stays cheap over long runs: a call repeated with the same arguments keeps only its newest output (older copies name their original, `context.restore` still reads them); a grown session that was idle for over an hour starts fresh; once per turn a nudge to compact comes when the context passes the compact size; `compact` without arguments starts with the context size; a handover keeps the next step, its check, blockers and rules. `context.restore` reads any own tool call by its id. Nothing has to be repaired.
- Cost per task: what a task and its split parts used shows where the task lives; `spend.used` tells an agent. One optional limit per task, `ai.taskSpendUsd` (default 0 = off), pauses the task once when it is passed.
- Scheduled work wakes this PC from sleep (Windows, with Start with Windows): `preferences.wakeForWork`, on when absent. Its Settings line says whether the power plan allows wake timers. Work that ran late after a sleep gets a note "Ran N min late: the PC was asleep." The Task Scheduler entry is rewritten with the wake flag at the next start; nothing else to repair.
- Undo for file overwrites: `files.write` keeps the version from before the task in `<data>/undo/<taskId>/` (kept 7 days); `files.undo` and the task menu's "Undo file changes" put it back. Copies that were skipped (no task, secret-looking names, over 20 MB) are named in the write's answer.
- Mail: sign in with a Google or Microsoft account instead of an app password (Settings › Apps › Add email). Existing password logins keep working.
- Links: both PCs redial a closed link (the larger id one step behind); the phone dials its PCs directly while the meeting server is unreachable and checks half-open channels every round; a synced line one device cannot read is asked for again instead of being skipped for good (STATUS.md's Sync line counts such lines); a person's line in a busy company chat is no longer dropped after 50 status lines. Nothing has to be repaired: links are rebuilt at start and the asking device catches up by itself.
- Phone: the bubble panel goes down when Back closes the keyboard on Android 10; header titles show whole; the resting bubble hides while the app is in front and the header icon pulls it out.
- Unattended runs stay quiet when nothing happened, give one notice per ask and say "Verified" only after a passed check.

## 0.3.61
- Links between PCs and between phone and PC hold over long use: a failed dial of another PC always sets the next try (before, an error other than "unreachable" stopped all tries until wake, unlock or a network change); a PC that linked itself during a try no longer counts as offline with a grown wait; going back to the app during a file upload no longer cuts the link; coming back and pulling down no longer opens two links at once. Nothing from an older version has to be repaired: links are rebuilt at start.
- Joining a company: one click picks a profile or account, no name field on either side. Local profiles: each PC chooses one before a company opens; existing companies keep their logins as profile "legacy" (.local-profile.json in the company folder).
- An agent's Activity page shows its steps newest first; each agent appends what goes to its model to one context.md (up to 4 MB). Old last-prompt.md files in agent folders are no longer read and can be deleted. context.md and last-run.md stay on their PC and are not synced.
- A turn that ends with its task open and nothing set to wake it gets one nudge to finish, wait or close; a task pauses after 20 automatic turns in a row or 3 turns without progress, until a person writes in it.
- Compaction refuses a handover under 200 characters and keeps the person's latest lines word for word.
- A person's model pick is put to the agent, which switches itself; only a dead engine is switched by the system.
- Asks: a choice can carry a deadline (its recommended option counts when it passes) and short choices and yes/no can be answered from the phone notification.
- Phone push waits while the person is at the PC; `shell.exec` can run a command in the background and wakes its task when it ends.
- A member's or agent's page lists only the chats you share with them.
- Android: "Listen for 'Hey Autark'" in Settings › General, off by default; the wake word opens dictation in the bubble, recognised on the phone.
- Sending silently is gone for people: no "Send silently" in the Plus or Send menu, no `/silent`. Agents still send quiet lines, and `wf send --silent` in the terminal stays for scripts. Lines already queued as silent still go out silently; old silent messages keep their mark. Nothing from an older version has to be repaired.
- The bubble is the same thing on your PC and your phone: the Autark logo instead of the old block, the same head and quick area, the same words. It keeps its size while you drag it, snaps back onto its icon in the sidebar, and is put away either there or with its ×. The right-click menu is gone. On a PC the icon shows in every company and takes the bubble over on a click or pull.
- Calls and meetings: one path instead of several for ringing, voices, the running meeting and who speaks. Answered calls now follow your speaking speed, a second speaker no longer gets the first one's voice, and a failed answer or decline can be tried again.
- A run you stop stays stopped, also after a power cut, and a quit of the app cannot be outlived by a running step.
- Settings › Models is one page: nine provider tiles, compact account rows with when a plan resets, and keys that belong to a plan.
- Phone audio in dictation says why Android asks its "screen sharing" question at every take: Android allows no shorter way, and nothing of the screen is recorded.
- Phone: when a smaller copy of a video plays, one short line explains why and how to get the full video. Where available, "Save to phone" saves the full file and says "Saved to Downloads" on Android. The player's broken "Download" option is gone. Nothing from an older version has to be repaired.

## 0.3.60
- An agent's profile lists its chats, and its open system prompt shows every text that acts on it.
- No model picker in chats: the agent's model decides. The AI's prompt has short hints on when a model or effort change is worth it.
- Calls: an AI can call you (or one of your devices) with a reason, in a private 1:1. The Calls tab in Settings is gone; realtime voice is under Models, Audio Port under Apps.
- Fresh model data: intelligence and cost scores per effort, and connected AI command-line tools are checked for updates every 2 hours.
- Parts of a split can tell their main agent at once when they finish. Nothing from an older version has to be repaired.

## 0.3.59
- First setup: "Public library" is ticked by default. Your own choice stays as it is.
- First setup and Settings › Security say plainly that the AI works worse in Secure mode, because it has to stop and wait for you.
- English only: the language choice is gone from first setup and Settings, and permission cards and the recording bar are English. Agents still answer you in the language you write in. Nothing from an older version has to be repaired: an old `ai.language` in settings.json is ignored.
- First setup has 2 steps: the saved-passwords card is gone, and so is "Import from browsers" in Settings. Your agents bring in browser logins themselves when a task needs them; a password file still goes in with Choose file… in Settings. Passwords imported before stay in your secrets.
- iPhone: the App Store (TestFlight) build no longer carries the feedback sender, so it passes Apple's check again. 0.3.58 never reached iPhones; this is the first iPhone build with the new sync. Check: Settings › About on the iPhone. Fix: update it from TestFlight.

## 0.3.58
**Update all your devices together.** 0.3.58 syncs in a new way: PCs and phones on an older version no longer sync with it, and they can no longer send feedback.

**Fixed**
- Feedback sends at once, also from the PC window. Write, add a screenshot if you like, press Send. If it does not go, you see why, and it is tried again.
- Chats are no longer empty on phone or PC: messages are stored on the device and new ones are added.
- Linked devices stay in step, also after long use or a long time offline.
- AI stays sharp longer: a much shorter standing prompt, and the AI compacts its own context when it gets long.
- No more check-in messages. An AI wakes when something happens: a message, a result, the time of a task, or something you asked it to watch.

**Simpler app**
- Team is in Settings. The AI tab and the Scheduled page are gone.
- One fixed panel instead of dialogs and pop-ups. The tour is gone.
- Adding a device shows the QR code right away.
- Shorter settings, one row per account.
- Tasks shows your own to-dos and one calendar, private and company.
- Agent and person pages are short: picture, name, role, Message.
- One model per agent. Your plans are used first, then credits. If the model cannot run, the agent waits instead of quietly taking a weaker one.
- Memory is plain notes with one search over notes, skills, secrets and past chats.
- The whole app is in English.

**Removed**
- "Remember why…" on a message: memory is plain notes now.
- The Telegram owner-link button in group chats.

**Also new since 0.3.51**
- Calls with several AIs take turns. You can answer on your phone a call that came from another PC, and an AI's call rings with a card, also on a locked screen.
- Secure mode: the "Allow once" card appears in the chat that is waiting.
- Import the passwords saved in your browsers, also during first setup.
- AI can read your Android phone's notifications and answer them (Phone use only).
- Android: long dictations in the to-do bubble are kept, and the normal copy menu works around the bubble.
- Dictation can use a Gemini key when no free or plan way is available and paid use is on.
- Linux: the one-line install now installs the .deb on Ubuntu, Debian and Mint.

**After updating**
- Your schedules and reminders are now tasks. A note "What was scheduled before" lists them.
- Some AIs start a fresh session once.

**What an older version may have left (check and fix)**
- Linked devices: every PC and phone needs 0.3.58. How to check: version in Settings › About on each. Fix: update it.
- Schedules and reminders are tasks now. Check: the company note "What was scheduled before". Fix: give a task an `at` or `when` again if one is missing.
- Agents start a fresh engine session; `<data>/engine-transcripts` is deleted. Nothing to repair.
- Feedback held by an older window is sent by itself after the update.

## 0.3.57
Dictation: a Gemini key (or another model that hears audio and is billed per use) now writes your dictation when no free or plan way can and paid use is allowed – before, it was left out and this PC's small model wrote it. A key may be named for speech to text only in settings.json (models with "uses": ["stt"]). When only the small local model could hear you, Autark says so once.

## 0.3.56
Android: the to-do bubble keeps a long dictation. A draft of any length opens and can be typed on – a draft over 8,000 characters no longer crashes the app when you tap into it. The draft is kept on the phone while you write, so a crash, Android closing the app or an update brings the same text back into the bubble, with its cursor; Send or Forget this phone clears it, and a kept draft no longer holds back the app's silent update (only an open bubble, a recording or attached files do). A line from the bubble, the Tasks line or the PC's floating button now goes whole up to 100,000 characters (before: 8,000, and the bubble cut the rest without a word); a longer one is refused and its words come back into the field. Nothing from an older version has to be repaired.

## 0.3.55
Linux: the one-line install (wget -qO- … | bash) now installs the .deb on Ubuntu, Debian, Mint and their relatives, and the AppImage only on other Linux (AUTARK_FORMAT=appimage asks for the AppImage anywhere). An Autark installed earlier from the AppImage keeps working and stays in place; running the line then installs the .deb next to it, and the app menu starts the package. Nothing from an older version has to be repaired.
Secure mode: on a German ask card the "Switch to Trust AI" button and its confirm step are now German too ("Zu Trust AI wechseln"), like the answer buttons. A shell ask without a reason from the AI now says which program it runs ("I want to run uname on this PC.") instead of only "a command".
Calls: when Auto picks the model, an AI's turns in a call now run on a small, fast model instead of the strongest one, so a call costs less and answers sooner. The first turn of a call switches the chat's AI to that model once (one cache miss); the turns after it stay there. A model you set for that AI, a Work model in Settings, or Model choice "Best" still decides first.
Calls: when a call starts while the side pane shows a website, the whole call card now shows at once; before, the page covered most of it and only a thin strip was visible until the pane was toggled. While the call card is open, a page it covers is hidden, and when you shrink the call to its small bar the page comes back below the bar. Nothing from an older version has to be repaired.
AIs: the examples in Autark's own instructions show a chat id as ID and say where to read it, so AIs stop writing a "ch_" in front or copying an example id. A line an AI still sends to "ch_" plus an id now reaches that chat or task. Nothing to repair.
Relay: a relay address on your home network – a .lan name or a Tailscale address (100.x) – now connects over plain ws:// too, like 192.168.x.x or a .local name. Public relays still need wss://. Nothing from an older version has to be repaired.
Tasks: the rows under "Asked by you" and the other work rows show the owner's picture (or initials) above the name. Nothing to repair from an older version.
Secure mode: when a step waits for your "Allow once" during a chat, its card now stands in that chat, right under the line that shows who is working – the same card as under Tasks, so an answer in one place counts everywhere; "Allow once" there lets the work go on in front of you. The card shows three buttons: Allow once, No and More; the "Always: …" choices and "Switch to Trust AI" are behind More, and the card no longer has the line about Settings › Security. "Allow once" on a card under Tasks now opens the chat that asked. Nothing to repair from an older version.
Local models: an AI on a model that runs on your own PC (Ollama, LM Studio …) now gets a first message from Autark less than half as long as before: on our test PC a 12B model read it in 2½ minutes instead of almost 6, so a first answer comes much sooner. Its tools for tasks, notes and the team are still there, one step away. While it reads, its live line says so after 15 seconds ("Reading your request · 2 min – a local model reads all of it before it answers") instead of a bare "Working". Cloud models get the same as before. Nothing to repair from an older version.
Logs: every picture and every transcription now writes one line to the runtime log naming the login or model that made it, for example "image via codex" or "transcribe via antigravity", and "… failed (code)" when a route did not. No prompt, file name or text is in the line. Pictures through the Google Antigravity login are no longer offered; transcription with it is unchanged. Nothing from an older version has to be repaired.
Models: the "too small" card is clearer. It says its numbers in its first line (for example "gemma3:1b has 32,768 tokens, this task needs about 50,880"); when no connected model is big enough its button is "Add a bigger model" and opens Settings; an older card whose Retry a newer card has replaced is greyed out until a bigger model exists. The chat's model button shows the model the card's pick set (it said "Auto" beside "Haiku 5.5"); a model whose plan you switched off is no longer a start model that "did not run" in every new chat, the chat just uses the next model; the card and the account test say what the provider answered when it refused a request or a limit, not only a fixed line; and a local server typed as its plain address (http://127.0.0.1:11434, without /v1) now works, saved as its /v1 address. A saved /v1 address is not touched. Nothing to repair from an older version.
Agents: an AI that starts a turn without its session (an API model like Claude Haiku, or a rebuilt session) reads its own record first; the line after that record now says "My record ends here. What is new since then:" instead of a bare "What is new:", which a small model took for the last line of its own last message and then "corrected" in your chat, though you never saw it. `chat.list` now says it lists only the AI's own chats: a colleague's 1:1 with you is a real chat that is not in its list, so a manager no longer tells a colleague that its chat with you does not exist. Nothing from an older version has to be repaired.
Search: notes, memory and files were also found by meaning, with a small model Autark downloaded by itself. That search is gone again since 0.3.58; search goes by words and tags (see 0.3.71).
Settings › Models › Voice: when this device has no voice to pick (the phone app), "Reading voice" shows plain "Default" with its hint written out in full, not a drop-down with one entry. On the phone, the top of the Settings list now says "Settings on PC <name>", so it is clear these are the PC's settings. Nothing from an older version has to be repaired.
Calls: in a call with several AIs, they now take turns by default – one speaks at a time. A profile that set calls.floor.mode itself keeps its choice. If the small model that decides the turns cannot run (no usable model, or paid use is off), the call goes on as before for the rest of that call: the first AI keeps speaking, and an AI you name by name still comes in; the log says so once. Nothing from an older version has to be repaired.
Agents can now keep a window or region screenshot as evidence: computer.screenshot with saveTo writes exactly the PNG picture the agent sees to a file (only with a window or region, never the whole screen; a window picture holds only that window, and says so when it is a screen copy instead). agents.split_results now says its steps argument is a number from 1 to 30. Nothing from an older version has to be repaired.
Phone answering: when a caller confirms the read-back with a "yes, but …" ("Ja, aber die Nummer ist …", "Yes but call after 5"), their words from the "but" on now go into the note, word for word, as "Caller's correction" under the message; before, the note went out as confirmed and the correction was lost. A plain yes works as before. Nothing from an older version has to be repaired.
Accounts: when an agent asks for the detected accounts and programs (accounts.detect), a Claude Code or Codex program that was removed since the last scan now shows as not installed, instead of the old answer. Nothing from an older version has to be repaired.
Calls: when paid use is off and no model can answer in a call, the call screen now says so once under its title, with an Allow button that turns paid use on – the same Allow as the notice that work is waiting. Before, only the voice's line told you. It stays there until paid use is on. Nothing from an older version has to be repaired.
Android: when the PC your phone uses is on an older Autark than your other PCs, the phone now moves to a PC that is up to date by itself – you no longer have to update that PC first. With only older PCs linked, nothing changes. Nothing from an older version has to be repaired.
Calls: answering on your phone now works when the call came from your other PC. Before, if your phone was linked to a different PC than the one that rang, or its link dropped for a moment just as you tapped Accept, the call never went live and the AI that rang you could not speak in it. Now the Android app takes the phone to the PC that rang and keeps it there for a minute (also across a short link drop), and a PC that did not ring sends the answer on to the one that did (after four tries it takes the call itself, so a call that is answered always beats one that is not). It needs the updated Android app; without it a call is answered on the PC the phone is linked to, as before. The log now has a line for every answer that arrives and for every one a PC refuses. Nothing from an older version has to be repaired.
Secrets › Import from browsers now finds every browser and channel (Edge Internal, Chrome Beta, Firefox in the XDG, snap and flatpak folders), shows how many logins each holds, and never leaves a password file behind in silence: if the exported file is not found after two minutes you can choose it, and after a cancel or a crash Autark offers "Import and delete" or "Delete" for any password file it finds. Nothing from an older version has to be repaired.
First setup: step 2 now names the model your Manager really answers with. With several local models it could name another one (for example gpt-oss:120b-cloud while gemma4:12b answered), because the line was worked out without a first message. Nothing from an older version has to be repaired.
Agent wakes: a wake that waited in the queue (a check-in, a task follow-up) now reads its tasks when it is delivered – the title and wait text as they are now – and a wake whose tasks ended or whose note was cancelled is not sent. Nothing from an older version has to be repaired.
Calls: an AI can choose a quiet or audible ring, its volume, and vibration. Every device plays the same soft bell. A ring nobody answers stops after 45 seconds, and the AI hears "Not answered", "Declined" or "Busy" – also an AI that joined the ring.
On a phone, the older ring channel with the system ringtone is removed with the first call after the update, so the ring never sounds twice; nothing has to be repaired.
Phone: an AI call shows as a card at the top of the app until you answer, decline or it ends, with the caller's face, role and an AI call label. When Android allows it, the call wakes the locked screen. Minimise without ending the ring, or return to it from the card or the notification. A ring your phone missed while it was offline comes back when it reconnects, with the time it has left. Decline says "Declining…" until your PC has it, and offers it again if it did not get through. A ring that began while the app was open also wakes the locked screen if you lock the phone meanwhile, and a phone set to vibrate buzzes for a call even when the AI chose no vibration.
Android: after this update the phone asks once more for Phone use, because what Phone use may do is now described anew. Tap to allow it on the phone; nothing else has to be repaired.

## 0.3.54
Secure mode: the card of a held step now says "Secure mode is on for your computer" (German: "deinem Computer") while that is your only computer, instead of its raw host name – right on the phone too. With another PC linked it still names the PC. Nothing from an older version has to be repaired.
Secure mode: when it holds a step, the AI now also learns where to change it (Settings › Security), hears the full reason once in a chat per turn – later held steps in that turn get a short "same as above", and another AI in the same group still hears it in full – and still gets the reason after you click No. A chat id written with a leading "ch_" now finds the chat. Nothing from an older version has to be repaired.
Models: with only a Google Gemini key, the Manager now answers. Gemini 3 models need a short "thought signature" sent back with every tool call, and Autark dropped it, so the second step of every turn failed. When a provider says a model is not available for your account (Google: "no longer available to new users"), Autark skips that model for a day and uses your next model in the same turn; before, it asked the same model again. The log now holds the provider's own words of a refused request (never your key or your text). Settings no longer says "Ready" for an image model that answers "no quota": the row says so, and another image model or your plan makes the image.
Messages: an AI can read the notifications that arrive on a linked Android phone and use a notification's own action, such as reply with text or mark as read, for any messenger, and `tasks.remind` can wake an AI when a matching notification comes in. Nothing to repair from an older version; it needs the updated Android app, and Phone use stays the only switch. After this update the phone asks once more to agree to Phone use, because the app now keeps arriving notifications in memory (it used to read nothing in the background); until you agree again, Phone use stays off, and "Not now" turns it off. A notification watch is refused with a short line when no phone with the Autark app is attached to the PC it is made on, or when the phone it names is not: make the watch from the PC the phone is attached to.
Calls: when the model's answer fails (for example an error from the provider), a free-voice call now stays open and you can speak again; before, the call ended by itself a few seconds later, and the chat's Retry did not help. Nothing from an older version has to be repaired.
Calls: on the PC the call now says "Listening" or "Speaking" under its title once the voice is connected, and "Listening" again when it goes quiet; before that it still says "Connecting…". When the free voice answers with a local model and is slow, the call card names that model in its "still waiting" note.
Calls: a room with no AI in its chat, such as the company room, now gets the ChatGPT Live voice like every other call, spoken by the company's lead, who is then added to that room as a member so you can see who joined; before, it fell back to the free voice and a spoken question got no answer.
Calls: the Live switch "Live voice with my ChatGPT plan" says in one line why it is off while its ChatGPT account is switched off or signed out, with what to do (switch the account on, or sign in again). The call menu says the same sentence, and the switch row and the call menu now follow one rule for "account is usable". Before, only a small grey line under it said that the voice works only while the account is on.
Chat: two ticks now mean the message is on the PC where the AI works (one tick: it is stored on the PC your window talks to); before, a window could show two ticks for an AI that runs on another PC. When an AI's PC cannot be reached, the chat says so in one plain line ("Konrad works on teydra-server, and that PC can't be reached right now. Your message waits and goes to Konrad as soon as the PC is back.") – no more "this PC", which was wrong on a phone – and the line stays until the wait is over: the PC is back, another PC took the AI over, the AI was archived or its PC removed. A message the PC refuses, or a recording over 20 MB, comes back into the field with one short line above it that stays while the field holds something, until you send again or dismiss it (before, a short pop-up that vanished). Nothing from an older version has to be repaired; a waiting line an older version wrote stays in that chat's history, folded like any status line.
Phone bubble: while an AI waits for you with `phone.wait`, the bubble now stays on the phone so you can write to it – also when it had already said it was done with your phone – (before, it went after 2 minutes without a step, and it did not come back for the wait). When an AI works in several parts, the bubble names the part too ("Manager · part title", also in its "is using this phone" and "is done" lines and in the empty field: "To: Manager · part title"). The round dot's field now says "Write a task", because what you type there goes to your tasks, not to the AI that uses the phone. Needs the updated Android app for the first and last point; the part title works with the app you have. Nothing to repair from an older version.
Secure mode: when a step of Claude Code, Codex or another coding agent waited for your "Allow once", the result Autark records for it (the task's work log) now says so on its first line, as it already did for Autark's own tools. Claude Code and Codex are told the same in their turn, so they no longer say a step "ran straight away"; other coding agents (ACP) get it only in the record, not in their turn.
Chat: a ready text to copy, such as a mail or a message, now breaks its long lines inside the box. Before, a long line was cut off at the right edge and you had to scroll sideways to read it. Program code still keeps its lines as they are.
Windows: a new Autark with no second device no longer makes Windows ask "allow access on public and private networks?" at the first start. This PC opens its door for other devices only once a device is linked, while it joins another device, or for 15 minutes after you open Settings › Devices (where its codes are). A device in another network still reaches it through the meeting server. Nothing from an older version has to be repaired; someone who pressed Cancel in that Windows question before may need to allow Autark in the Windows Firewall to link a PC on the same network.
Old data: after "Bring back all my old data" and then "Switch back…", the question "Should your AI try to bring back the rest of your old Autark data?" no longer shows twice – a new question closes the open one of the folder before it, so only one stays. Nothing to repair; a doubled card left by 0.3.52 can be dismissed.
First start after your old data could not be opened: the Welcome screen now shows the question "bring back your old data?" with its answer buttons, so you can answer it before setup (before, it waited under Tasks › Other, which does nothing while setup is open). Answer there or later under Tasks, the same way. Nothing from an older version has to be repaired.
Calls: a call on your phone no longer ends when the phone's link to the PC drops for a moment. The Autark app closes and opens its direct link to a PC again whenever it checks it (when you open the app or the network changes), and a call used to end the moment its link closed, even though the link was back a second later. Now the call waits up to 30 seconds for your phone to come back, and the phone's new link takes the call up by itself – also when nobody says a word. Nothing to repair from an older version; it needs only the updated PC, not a new Android app.
Secrets: when a linked PC refuses a secret for good (for example a login with no fields), Settings › Secrets now says so above the list – which entry, which PC, and what to do (fill it in or delete it); it is copied again by itself once it changes. Before, only the log knew. Nothing to repair from an older version; a PC still on an older version cannot report it.
Linked PCs: a PC that was away no longer rolls back what the others changed meanwhile. A change now counts by how much of the company its PC knew when it made it, not by its clock, so a done task stays done, an ended note stays ended and a read chat stays read when an old PC links up. PCs on an older version link only to update first. Left over from an older version: task rows, notes or read marks a returning PC put back before this version; how I check: a task whose "stuck since" or notes are older than the last events in its quest thread; how I fix it: set it back from the thread (tasks.update), nothing runs by itself.
Agents: a split part that is still running when its agent moves to another PC is no longer lost: it is cut on the old PC and runs again from its brief on the new one (once, told why), and its result wakes the agent there. Before, the part ended 'Stopped' and the agent had to start it again. Nothing to repair from an older version.
Phone: a video that plays as a light version now says so in one line under the player ("This is a light version of the 10.0 MB video, so it plays smoothly here."), and how to get the full file: "Save to phone" when the phone can take it, or the phone's own way out when the file is over its size limit. Nothing to repair from an older version.
Chat: an AI on a local model (Ollama, LM Studio …) can take many minutes for its first answer on a weak PC. After 3 minutes with no words, its live line (chat header, work list, phone) now says "Still working · 4 min – local models are slow" and counts the minutes, instead of a bare "Working". Nothing to repair from an older version.
Settings › Models: a plan sign-in that ran out after 5 minutes now shows its "stopped" line once (it showed on the account row and again under the buttons), and it says to press Start again and use the new link, because a link from an earlier try no longer works. Nothing from an older version has to be repaired.
Chat: when you answer an AI with a short "thanks" or "OK", it now answers in a line or two. Before, it often sent a status report and asked its open questions again.
Settings: a switched-off account has one On/Off switch, no extra "Switch on" button beside it. Under Models › Uses › Advanced "Speech" is now "Voiceovers" (the voice for narration and audio files), so it no longer looks like "Text to speech", and each use's description shows whole instead of ending in "…". Settings › AI says that text updates are off in this version and an app update turns them on, instead of "The last check did not work". When an agent shows you its own browser, the side pane now opens, also while you are in Settings. Nothing to repair.
Calls: when paid use is off and nothing else can answer, the voice now says so and that Allow in Autark turns it on, instead of staying silent; it says it again after each new thing you say. On the PC the call now says "Listening" or "Speaking" under its title once the voice is connected, and "Listening" again when it goes quiet; before that it still says "Connecting…".
Calls: when the AI you talk to in a call cannot start its answer yet because the PC is short of free memory, the call card now says "waiting for available memory" instead of "working", and the voice tells you once that the answer will come in the chat. Before, the voice said "one moment" and then stayed silent.
Accounts: when Claude Code or Codex is removed from the PC while Autark runs, the account now says "… is not installed" at once and Autark installs it again, without a restart; before, the card said "Claude Code did not answer the account check" until you restarted. Nothing to repair from an older version.
Connected apps: a home server at a .lan or .home.arpa name or at a Tailscale address (100.x) now connects over plain http too, like one at 192.168.x.x or a .local name, when you add it yourself in Settings › Apps › Add by address. Public servers still need https://, and a link-local address (169.254.x.x) still does not count as home. Nothing from an older version has to be repaired.
First start: the message Autark sends for you when you click Start now shows as a small note, not as if you wrote it. The Manager reads it as before. Nothing to repair; a start from an older version stays as it was.

## 0.3.53
Small local models: a tool call written as text with single quotes or `None` (a Python dict) is now caught like the JSON one – you see "The model wrote its tool call as text … Retry", not the raw text. On a PC with only local models, the background memory line now never runs beside a turn (it held the turn's model up for minutes), so the turn is never held up by it. Nothing from an older version has to be repaired.
Chat header: while an AI thinks, a person whose language is not English now reads a plain "Thinking" instead of the model's own long English thought; an English profile sees it as before.
Calls: after a call, the item in the chat now says what came out of it – the answer, the list, the numbers themselves, up to six lines – not only that there was a call. Nothing from an older version has to be repaired.
WhatsApp bridge skill: safe by default. Only the person's own "Message yourself" chat reaches the AI; another contact or group only when its number is listed in `allowed` (an empty list used to mean everyone), and answers go to that same chat, no longer to whoever wrote last. The skill now holds two files, `whatsapp-bridge.mjs` and `filter.mjs`. Left over from an older version: a copy in `<data>/connectors/whatsapp/` without `filter.mjs` still lets everyone write to the AI. How I check: `<data>/connectors/whatsapp/` exists and has no `filter.mjs`. How I fix it: stop the bridge, copy both files from the skill (knowledge.open whatsapp-bridge), keep `config.json` and `auth/`, check `allowed` lists only the people the person wants, and start it again. Nothing is used on a PC without that folder.
Models: when a model says no to a normal task, Autark asks one other model of your accounts, and its answer takes the place of the "no": the refusal no longer shows in the chat (only in the turn's log), and one quiet line names the model that answered. When the second model says no too, you get one plain line instead of two refusals. A refusal about your accounts, money or security never goes to another model.
Agents: a result an agent makes from your files now lands beside those files, everything else in the workspace; and on "like before" the agent opens the earlier result and keeps its layout. Nothing to repair from an older version.
Mac: when Autark could not start, could not bring back your old data, or its window stopped working, the message shows in a normal window, so Quit in the Dock or from another app ends Autark while it shows (before, the message box made macOS cancel the quit).
First setup: when you use a small local model (Ollama), your Manager no longer answers with one that cannot use tools, such as gemma3:1b, as long as another model can. If none can, step 2 says in one line that this model cannot use tools, so the Manager cannot work with it, and offers Choose another model. Nothing from an older version has to be repaired.
Agents: an agent's name, face, voice and settings are no longer lost when another PC takes it over or gives it back. Before, a PC that was behind could write an old copy over the newer one. Now the newer one always stays. An agent that already lost its face or voice gets one new quiet task to make it again when Autark opens (once), and a portrait you set yourself stays.
Linked PCs: a stored secret that the other PC cannot accept (for example a name it does not allow) is tried once, not again at every connection, and the other secrets keep syncing. The log there names it, never its value. Change and save the entry, and the new version is sent. A short fault, such as a busy keychain, is still retried.
Calls: ChatGPT Live on a ChatGPT plan works again. The plan route now speaks only ChatGPT's own voices, and a call opened with another voice (such as Marin) was created but never started – the card stayed on "Connecting…" and the free voice took over after about 18 seconds. Each agent voice now speaks the ChatGPT voice of the same tone in such calls (its own voice stays everywhere else), and a call the provider never starts is now named at once in the log instead of after two more tries.
Moving an AI to another PC: the parts it had started (its split work) now move with it. On the new PC the group and the finished results can be read again and arrive in its next turn, and a part that had not finished says so ("the agent moved to another PC") and does not start again on either PC. Both PCs need this version; a part's steps stay on the old PC, only its result comes along.
Settings › Apps: a plain http:// address that is not in your home network (and not this PC) is stopped in "Add by address" and in "Paste config" – the dialog says "This address needs https://. Plain http:// works only in your home network." and Connect stays off, instead of adding an app that only shows an error. Every connected app also has a visible Remove button on its row (the right-click menu keeps it). Nothing from an older version has to be repaired.
Calls with the free voice: when its model is slow (for example a local model on a busy PC) and has said nothing after 12 seconds, the call now says "Das dauert gerade etwas länger – einen Moment bitte." (in English: "This is taking a little longer – one moment, please."), the call card says why, and the voice keeps waiting up to 45 seconds. With still no answer after 45 seconds, or when its model stops with an error, the call says "Die Antwort kommt im Chat." (in English: "The answer will come in the chat."), and the agent answers there. Before, every answer was cut at 12 seconds and the call stayed silent. Nothing from an older version has to be repaired.
Agents: "show my browser" (browser.show without an address) no longer says the browser is in your pane when it is not open – it says so and puts nothing there; a browser that still shows a blank page says that too.
Agents: when another AI refuses a question before answering (wrong key, no credit, too many requests, no connection), the answer now says nothing was billed instead of "unknown"; when the provider did report usage, it counts as billed.
Settings › Models: "Live voice with my ChatGPT plan" says "Works only while this account is on." while its ChatGPT account is switched off – calls never use it then, though the switch itself may show On.
Calls: with the free voice, the AI now speaks aloud from the start of a call you began, also before you said anything – for example when the free voice takes over from ChatGPT Live or an agent tells it what to say. Before, those first lines only showed as text until you spoke.
Models: an API key whose entry in settings.json says what its models are for ("uses", for example only images) now does only that – on "auto" it no longer answers agents' turns or Autark's own small decisions, as it already did not take calls or other media. A key without "uses" works as before, and a model you choose on purpose (Work set to it in Settings › Models) still runs. Nothing from an older version has to be repaired.
Letters: every AI now has the writing-style skill's short rule in front of it each turn, also when it never opens the skill: a finished letter comes as a PDF in the same answer, without being asked, and says only what you told it – no legal claim and no search through your files that you did not ask for. A file the AI wrote in that turn and names in its answer by a short path (`Workforce/Brief.pdf`) now opens with one click, like a full path. Nothing from an older version has to be repaired; a changed copy of writing-style in `<workspace>/skills` keeps its own text.
Linux: Autark no longer crashes (core dump) when it is closed from outside with all its processes at once, for example with `pkill autark` or by stopping its service: the quit now runs to its end.

## 0.3.52
Small fixes from the 0.3.51 check, nothing to repair from an older version. Settings › Models: when Test finds a wrong API key, the whole reason shows (it was cut off) and it points to Settings › Models, where keys are added (it said Settings › AI). Settings: a search no longer stays when you leave Settings and come back, so every page shows again. Settings › Calendar: the start of "Working hours" is wide enough for its time again. Calls and meetings: the voice menu says what really keeps a voice off – no ChatGPT plan login, the "Live voice with my ChatGPT plan" switch off, or that login itself off or signed out on this PC – and paid voices point to Voice in Settings › Models (there is no Settings › Voice). Agents: asking another AI by a word of its name, such as "haiku" or "flash", now finds it; when the model was found but cannot answer, the reason names it. Settings › Models: one line above the accounts says that On and Off are for this company only – every company on this PC has its own switch for each account.
Secure mode asks once per job, not per step: a phone job asks one time to look (read only) and, only if it needs to tap, one time for each app it taps in ("Sara wants to tap and swipe in WhatsApp") – each for that job only; the home screen counts as looking. A step in Autark's own app on the phone, or where the app in front cannot be read (locked, screen off), asks every time; if another app came to the front while a step waited for the answer, the step does not run. Telling the home screen apart needs the updated Android app (an older one asks for the home screen like any app). Typing, installing, removing apps, changing a setting and copying files still ask every time. A step a fixed rule forbids (adb from an AI's shell) is refused at once instead of asked. An ask ends with its job: when the job is over, or the app starts again, it leaves "Needs you" (asks that older versions left behind end by themselves at the first start of 0.3.52). Phone status no longer fails with "too much data" and now shows free storage and what takes the most space.
Models: a stored card or payment secret can no longer be used as a model account's API key, in any mode and also by an account added earlier.
Android: when you accept an AI's call on the phone's own ring screen and the call still cannot start (for example the microphone is refused), the call's ring card shows again in the app, so one tap tries again while it still rings.
Calls: a ChatGPT Live or GPT-Live call no longer drops to the free voice when its connection breaks for a moment (a short network cut, for example): Autark connects to the same call again within seconds.
Calls: when your ChatGPT plan login is turned off or needs a sign-in, a call now says so in one line, instead of naming another voice or switching to the free voice without a word.

## 0.3.51
Secure mode: an AI can no longer use a stored card or payment secret by handing its handle to "test connection" (accounts.test) or to a new model account: the handle is now checked for the AI that asks, like in web.fetch or shell.exec, and nothing is sent. Your own Test and Add buttons work as before. Models: when a task stops with "This model is too small for this task", Choose model now lists only models that can run right now. One click picks one and tries again, and the button shows the model you picked; a model that only a pay-per-use key can run asks "Billed per use – allow?" once. If the picked model cannot run, the card says why (and the log has it) instead of "too small" again. llama.cpp, LM Studio and vLLM get the same card as Ollama.
Nothing from an older version has to be repaired.
Meetings: when people on different PCs are in the same room or group call, each PC now also sends the live AI voice of its agents to the others, so everyone hears it, not only the person whose PC runs it, and it passes on whether a camera or a shared screen is on. The meeting screen that shows those pictures comes with a later version. Both PCs need this version; phones hear as before. The voice that reads a chat line aloud is unchanged.
Usage count: one switch, "Count my use anonymously", in Settings › General on the PC and in the Android app. It is one value for all your devices: off on one is off on all of them (a PC counts nothing after it has the new value; the phone follows it the next time the app is open). On is the default, as before. If you had turned the phone's count off, that is carried over to your PCs once. The environment variable AUTARK_NO_COUNT still switches the count off on a PC, for test setups. Left over from an older version: a PC whose settings.json still holds `usage.count: false` from versions 0.3.21 to 0.3.28 (the switch of that time, ignored since 0.3.29) now counts nothing; that was the person's choice then. How I check: `usage.count` in the PC's settings.json. How I fix it: ask the person whether the count should be on; Settings › General has the switch. Android and PCs on an older version keep their own rule until updated.
Agents: an AI can now ask another AI you have a login or key for – Grok, Gemini, GPT or a cheap or local model – one question. Only the question is sent: no files, never its instructions, memory or your profile. Only the model it names answers: when that model cannot run now, nothing is sent and the answer gives the reason the model list shows – no other model or provider steps in. With paid use off no pay-per-use key is used. A paid answer counts as the agent's model cost, also a blank or failed one the provider charged; when the provider reports no usage, the cost shows as unknown, never as 0. When an agent names a model, a family word such as "grok" or "gemini" now finds the best model of that family.
Android: when you accept an AI's call on the phone's own ring screen, the app no longer shows a second ring screen (with its own sound) on top of the call in the seconds before the voice starts. Nothing from an older version has to be repaired.

## 0.3.49
Updates on Linux (.deb): Settings › About has a "Check for updates" button. It asks for a new version right away instead of waiting for the next automatic check.
Updates on Linux (.deb): the password window now says "Autark needs your password to install its update" and names the version, instead of a long system command. Before anything is installed, the system itself checks with the published Autark release on GitHub that the package is exactly that release and newer than the Autark you have; any other package is not installed. This check needs the internet: without it, Autark says the update could not be checked and offers the download with the terminal command.
Updates on Linux (.deb): when you close the password window, nothing changes and nothing counts as failed: the button shows "Update" again (no check mark) and one line says "Update cancelled". The next click asks again.
These three work from 0.3.48 on: the update from 0.3.47 to 0.3.48 still shows the old password window once.
Calls show Connecting, Listening, or Speaking to match what the call is actually doing.
With a Claude API key, an answer the AI wrote right before it used a tool could stay hidden as a thought; the AI is now told and writes it again, so it reaches the chat.
Tasks › "Asked by you" keeps tasks you asked for even after an agent passes them on.
Models: Test on an API key or a model server now sends one tiny chat message, with the model your chat would use, instead of only reading the list of models. A key that lists its models but is refused a message (for example a promo key) turns red at once, with the provider's reason and what to do. With a key billed per use, your click on Test sends that one message also while paid use is off.
Calendar: before an AI reads your calendar, connected calendars older than 2 minutes are read again (it waits 8 seconds at most and otherwise says from when the entries are). Google refusals and a lost network during the sign-in now say their cause.
Easier to read after the first start: the chat list shows a question's own words instead of "[choice]"; a task you asked for that is finished is no longer struck through and says "Answer ready" with the time (struck through now means dropped only); and your Waiting list no longer shows the team's own setup chore (for example "Give yourself a face and a voice").
Chat: when a small or slow model writes a broken message block (code-like text such as "<chat> <id>…") instead of an answer, you now see the short line "nothing ran – press Retry or pick a model that can use tools" instead of the raw text. Nothing from an older version has to be repaired.
Local models: Autark skips the helper when it would run alongside your turn on a local model. If the helper starts before your turn and takes too long, Autark stops it so your turn can start.
Offers: Autark's own offers (take over the passwords saved in your browser, give OpenAutark a star) no longer stand under an answer. They come one at a time, at most one a day, when you open the app or a new chat and nothing else is going on.
Permissions: when an AI asks before it does something, the ask now starts with one plain sentence in your language; the exact command is under Details.
Publish: say "put this online" and your AI puts the files on a public link, on your own free Cloudflare account – also before you have one: then the link works for 60 minutes until you claim it. No new setting.
Watch: an AI can now wake up when something changes, not only at a time. Its reminder takes one more thing to look at: a web page or a price on it (read every 15 minutes), a folder (a new or changed file), mail with certain words in the sender or subject (bills from no-reply addresses too), or a link that another program calls on this PC. It wakes with its note and what changed, every time, until it cancels the watch. No new screen or setting; the AI lists and cancels watches like its other reminders. Nothing to check or fix on older PCs.
Dictation: when a spoken request names something as if it already existed ("make the cube less colourful" for a new flyer) and the AI finds it nowhere, it now takes it for a misheard word (here "Entwurf", the draft) and says so. Before, it could search your files for a cube, find none and draw one.
Phone bubble: a line you type in the bubble now goes to the exact agent run that holds your phone – also a split part – at once, even when the run makes no more phone calls; the answer shows in the same bubble when the agent answers with phone.say. Other chat replies are not mirrored there. An older phone app, or an older PC, still gets the line as a chat line as before.
Calendar: only one of your PCs writes to a Google account. Connect Google once more on each PC (Autark then learns Google's own id of the account), then choose the writer once while all your PCs are on (an agent does it: calendar.connect, action writer); the other PCs confirm by themselves. A PC that was alone stays the writer when a second PC links; with two or more PCs, an existing setup only reads until someone chooses a writer. The other PCs keep reading and say in one line why they do not write. If two PCs choose at once, both only read until one is chosen again. A writer PC that is no longer linked blocks the change until you confirm that its Google access was removed or that PC was wiped. Changing the writer no longer makes a second copy of your to-dos in Google.
A refused API key says so now: the banner and Settings › Models name it and offer "Replace key", which keeps the connection's place. Before, it said "slow or busy" and never recovered. Agents ask for passwords and keys only in a secret form field, never in the chat.
First setup: Start no longer stays grey until a company is typed – the company is optional (name it later in Settings › General). The language field now reads "Your team's language" with "Menus stay in English.", so choosing Deutsch no longer looks as if the app should switch. Nothing from an older version has to be repaired.
API keys: a key whose start names its maker (sk-ant- Anthropic, sk-proj- OpenAI, AIza Google, sk-or- OpenRouter, gsk_ Groq, xai- xAI, sk_ ElevenLabs) is never sent to another provider. Pasted into the key form, it switches the Provider to its maker; Test and Add refuse it for another named provider with one line, before anything is sent. Nothing for me to put right on a PC.
First setup: each AI plan is listed once, with "Sign in" on its own line; the buttons below are only "API key" and "Local server". Nothing for me to put right on a PC.
Calls is now called Meetings. The rooms come first, each with how many are in it and one Join button; "+ New meeting" makes a new one. A meeting has its own screen: a tile for every person and AI, your camera or screen, the buttons Mute, Camera, Share, Chat and Leave (each with its word), the room's chat beside it, and a soft sound when someone joins or leaves. Leave takes only you out; the meeting goes on for the others. Calls with one person or a group are further down on the same page.
Calls: there is no "Move call here" any more – Join on another of your own devices brings your voice there, and your other device stays in the call quietly (mic off, no sound, its screen or camera still shown); its Join brings the sound back.
Calls: a call between two people now ends for both when one of them hangs up. A room's meeting never ends for the others when someone leaves, and the room's AI colleagues are there from the first join, listening until they are called on.
Nothing from an older version has to be repaired.

## 0.3.48

Phone: the phone bubble's "Chat for call" list now shows names (a chat with one AI goes by the AI's name, as in the app) instead of chat numbers, and a line under the call button says whom a tap rings, for example "Call Lukas". After you pick a chat while typing, the bubble stays above the keyboard (Android app 0.3.47). The names come from your PC, so it needs 0.3.47 too: with an older Autark on the PC the list shows a chat's own title, or "Chat".
Speed: with many agents at work at once, Autark no longer falls behind so far that they lose their tools ("workforce" connect timeouts). It now works out far less often who stopped with work open, and while it is still behind it lets further background work wait a few minutes (the line says "Waiting – Autark is busy"). What you ask for yourself is never held for this. It uses the same switch as "Wait when memory is low".
Chat: call cards show "Call ended" after hang-up. A window with many chats had asked the PC for all their updates in one request, the PC refused it, and changes to lines already shown never arrived: cards stayed on "On call" and the call panel on "Connecting…", and edits, deletions and streamed answers could stay unshown the same way.
Group calls with a GPT Realtime or Gemini voice: the speaking mark and the lines agents read now name the agent whose voice it is, as the chat shows it, and that voice now speaks as that agent, not as the call's lead.
Linked PCs: when one of your PCs froze for a while (for example when memory ran out), the link to your other PC could stay dead for minutes while it still looked linked, and calls to it timed out. Such a connection attempt now counts as failed and is tried again after 1, 2, 4 … up to 30 seconds, so the PCs find each other again within about a minute.
Chat: in a chat where a call had folded many lines into one call card, you could not scroll back to older messages. The list now loads older lines by itself until there is something to scroll.
macOS: the small guide that explains the keychain request now opens below the macOS password window; before, that window hid it.
Phone apps: when the PC your phone was talking to goes away (a restart, an update) and another PC of your company takes over, the app now loads again from that PC. Before, Settings and About on the phone could keep showing the old PC's name and version until the app was opened again. It takes the new phone app; nothing on a PC has to be repaired.
Phone: an agent can fill your phone's dialer with a number or a code (for example a carrier code like *#61#) with phone.open and a tel: link. Nothing is dialled until you tap Call. Through the Autark app this needs the Android app 0.3.48; over ADB it works as is.
Calls: an AI can now answer your phone when you don't pick up. Tell an agent "take my calls when I'm busy"; it sets this up with you. You need a phone number of your own at a provider (Twilio first) and a public web address that leads to this PC. The agent shows the carrier code that sends missed calls to that number and opens it in your phone's dialer, and you tap Call yourself. The AI first says that it is an AI. It cannot do anything for the caller and does not know your private things. It only takes one message: it reads the message back and keeps it only after the caller says yes. After the call the message appears in your chat with that agent. Nothing is recorded. It is off until you turn it on, and the setting stays on the PC where you set it.
Models: the model list under the chat box shows each model once, and "Auto" no longer names a model beside it. Autark picks the account for the model you choose; a model that cannot run now is greyed with the reason.
Usage count: the environment variable AUTARK_NO_COUNT (any non-empty value) switches the anonymous count off, for test setups and PCs that should not be counted. Nothing from an older version has to be repaired.
Skills: a search now shows a skill from the public library only when it fits the job well, not when it only shares a few common words with it. Before, most public skills shown did not fit. Agents now also see the tools to search and open the public library in their list. Nothing from an older version has to be repaired.
Phone: recording your unlock keeps only the last try – the last pattern drawn, or the PIN up to the keypad's OK – so a wrong try before the right one is not saved and not entered again on every replay. "Try again" (outside the lock screen) goes back to Start, the bar says "Saved." after Stop, and it asks to lock the phone first for an unlock (Android app 0.3.48).
Computer use on Linux: GTK apps started by Autark or an agent now show to computer use (they inherited NO_AT_BRIDGE=1 from the app and stayed invisible). When the desktop's accessibility bus cannot be reached or was restarted, listing windows now says so instead of showing none. Left over from an older version: an app an agent started that is still open stays invisible. How I check: it shows on a screenshot but not in the window list. How I fix it: close it and open it again (ask first if it may hold the person's unsaved work).
Secure mode: when you ask for something in a chat and the AI makes itself a to-do for it, that to-do now says "Waits for you: allow a step" while a step is held, with one tap to the question.
Faces and voices: an AI making its face and voice no longer asks you for any permission (before, Secure mode asked to run a shell command, and your first question could wait behind that question). The app now rolls the portrait's dice and picks the voice itself. In a new company these tasks start only after an AI has finished its first reply to you, and the task now opens by itself when its short wait ends. A face task that an older version left waiting starts by itself; nothing to repair.
Secure mode: the app's own guides for the AI now use its tools directly where they went through a shell command before, so it asks you to allow a step less often. The AI can also read the list of call voices without one.
Faces: new teammates get many more looks to pick from, so two of them are less likely to look alike.
Permissions: when a step waits only because Secure mode is on, its permission card has "Switch to Trust AI" beside the answers (under them on a phone). One tap asks "Change the mode?" as Settings › Security does; after "Yes, change it" the waiting step goes on by itself. A step that Trust AI mode would ask about too has no such button.
Files: when an AI deletes files or folders, it now picks the way that fits, as a person would: into the Recycle Bin (macOS, Linux: Trash), where they can be got back, or deleted for good to free the space. The same checks as before protect company data, browser profiles and the app. Where the bin cannot take something (a network drive, or a PC where Autark runs without its app), nothing is deleted and the AI is told so; it can then choose to delete it for good.
Nothing from an older version has to be repaired.

## 0.3.47

Calls: when the live voice goes mute or drops before it said anything, the lines an AI gave it (call.say) are no longer lost: the free voice takes over after a few seconds and says them. Before, the call could stay silent.
Nothing from an older version has to be repaired.

## 0.3.46

Chat: when an AI finishes work you asked for, it is now told that its closing words are a message to you, so it writes them to you as "you", with only the result, a question only you can answer or a step only you can take – not a report about you or team news. When it already posted a normal message to that chat after your line, the closing words are not posted a second time; a quiet note or a message into another chat no longer counts as your answer.
First start: the Manager's greeting now says you can type your first small job, or press the microphone below and say it.
Models: switching an account off in Settings › Models (or asking an agent to pause it) is clearly for this company only. Other companies on the same PC keep their own switch for that sign-in, so a plan that belongs to one company (for example a customer's) can be switched off in all the others. It already worked like this; now the switch and the agents' tool say so.
Letters: a finished letter now always comes with its PDF to print, also when you did not ask for a file, and it says only what you asked it to say. A letter shown as a web page (.html) now has a Print button too.
Models: when an AI plan's program (Google's Antigravity, for example) answers only with its own ⚠ notice that the quota is used up or the licence is not valid, Autark now treats that as a failed account, not as the AI's answer: the notice is no longer posted as the AI's message, and with a used-up quota the work goes on with another model.
Meetings: when the model that decides who speaks up does not run on a ChatGPT plan (for example Claude Haiku), Autark now gets it ready as the meeting starts instead of on your first sentence. Before, that first sentence and now and then a later one took too long, so nobody besides the one already talking joined in.
Nothing from an older version has to be repaired.

## 0.3.45

Models: the owner can approve a direct Anthropic API key for prepaid credits on this PC after checking that its Anthropic account has a credit balance, no payment method, and no auto-reload. With paid fallback off, Autark uses the approved key only when all eligible plans report their included quota is exhausted. If the key changes or its credits run out, Autark waits for the owner to check and confirm it again. Other API keys stay blocked.
Models: one failed connection to a cloud AI provider no longer pauses that account for 5 minutes. The work is tried again after about a minute; only three unanswered requests in a row count as an outage and pause the account.
Sign-in: after a PC wakes, starts or is online again, Autark waits up to 3 minutes for your other PCs to bring a newer sign-in before it asks anyone to sign in to Codex or Claude Code again – no sign-in task and no woken agent when the login arrives by itself. A PC without a linked PC asks at once, as before.
Updates on Windows: when a PC runs several companies, every company that was running starts again after an update. Before, the installer's close looked like the person quitting, so another company stayed off until something woke it, and linked PCs could not reach it.
Phone: an agent can read the status of a phone linked through the Autark app (battery, charging, screen, network, free storage, versions) and Autark's own diagnostic log over the app's link, also on mobile data and without a cable or ADB. Both are read-only, need no new Android permission, and work only while Phone use is on in the app (an older Autark app answers that it needs an update). The log holds Autark's own lines only, with tokens, keys, passwords, e-mail addresses and phone numbers masked before it leaves the phone. Installing, app and setting changes still need ADB, and say so instead of failing.
Chat: a "</chat>" that an AI writes inside code no longer cuts its message off there, and a closing tag with a space or line break in it now closes the message too. A message an AI sends into a chat no longer shows the internal "<idle/>" mark.
Mac: at the first start after the rename, when the one-time Keychain prompt is not answered within 2 minutes, Autark now shows what to do and keeps that one prompt open: click Allow to continue, or Don’t Allow to cancel (to quit, click Don’t Allow first). It opens no second request while the first one is waiting, so password windows no longer pile up. When the copy was refused or failed, the box offers Try again (Autark starts anew and macOS asks again) and Quit Autark, and both really close Autark – also Quit from the menu or the Dock. Nothing is changed before the copy: the data stays where it is and the original key stays untouched, so no new key is made. A data folder that holds only the key-name note is no longer set aside before the copy.
Phone: a call from the phone bubble runs in the background again. The app comes up only until the call is connected, then steps back to where you were; the dot shows the agent's initial in a ring (white while connecting, orange when live) and one tap on it ends the call. Tapped inside the open app, the app stays open (Android app 0.3.45).
Nothing from an older version has to be repaired.

## 0.3.44

Phone: while an AI uses the phone, you can tap its bubble and type to it. Your line goes to that AI at once and shows in the bubble. This needs the Android app 0.3.44; an older app shows no field. If a line cannot go out, your words come back into the field.
Phone: the call button in the phone bubble no longer waits for the chat's name. With a chat chosen it starts the call right away; before, a slow or missing name could leave "the chat for the call is still loading" under the input, and the call never started (Android app 0.3.44).
Phone: the bubble's call button also works on the first tap when the bubble has no chat yet: it takes your last chat and starts the call instead of saying "pick it here". The bubble's and the call's own words (buttons, notices, lines) are now English like the rest of the app (Accept, Decline, Calls); before, they came in German when your Autark profile language was German. The profile language still decides how agents speak with you and how your dictation is heard, and a change of it now reaches the phone without linking it again.
Permissions: while an AI's step waits for your Allow once, Always or Decline, its task says "Waits for you: allow a step" in the Tasks list and at the top of the task. One tap opens the question. After you allow a step, the result starts with a line that says it waited and which button you pressed. This line also wins over an older "This model is too small for this task" line.
Tasks: a new short list “Asked by you” shows what you gave to others – with who has it and what it is doing – until it is done (today’s done ones stay, faded). It no longer drowns in the long lists of everyone’s work.
First setup: the AI card names a plan row as its button ("ChatGPT plan", "Claude plan", "Google plan"), with the program's name as the small grey line. Installing says "Installing the ChatGPT connection… (1–2 min)". While a plan sign-in is open and nothing else can answer, Continue reads "Continue without AI". The Manager's first greeting no longer asks about a password and a GitHub star; Autark asks once, after an AI's first finished reply. A company that already had replies counts as asked, so nothing is asked again. The Secure-mode line no longer shows over an open chat.
Phone: recording a code or pattern for the AI is now your own Start and Stop. A small red bar waits at the top (drag it up or down), and nothing is seen before Start. ↺ Redo clears a try and ✕ cancels. The bar shows over the lock screen and keeps the screen on, and a second recording on the same phone is refused instead of ending the first. You have 90 seconds to tap Start and 90 more to tap Stop; a timeout says so on the phone. On the lock screen there is no Redo, because a second try would count against the lock. When the AI enters an unlock recording, the phone wakes and swipes up to the keypad or pattern by itself.
Settings › Calendar: a calendar added by link shows a "Read only" tag and says how to let the team add appointments (connect Google, Microsoft or iCloud). When no connected calendar can take an appointment, the AI says so in one line and names the fix; it no longer hands out a Save link.
Faces and voices: every AI gives itself its own face and its own voice. A new AI and, after this update, every AI that still has initials, an emoji or no voice gets one quiet task, "Give yourself a face and a voice" (one per AI, no chat line, no ping). It makes a cut-paper portrait and picks a voice no teammate has, from the voices this company's calls can speak (about 18 across OpenAI and Google). Settings › the AI › Voice shows it with a Play button, and Make a new portrait asks for a fresh face. A photo or voice you chose stays. On a call that runs on the other provider, the AI speaks with the voice of the same tone there.
Calls: an AI may ring you as often as it needs. The limits of 3 rings an hour and one ring per AI every 30 minutes are gone. An AI still rings only once at a time, and your own "Display only" device setting and the night hours still keep a ring quiet.
Mac: some older Mac installs show two macOS Keychain prompts once, when Autark moves its saved key to its own name. Choose Allow for both.
Nothing from an older version has to be repaired; an unlock recording made before this still replays. An AI that already has a portrait and a voice keeps both, and one whose face-and-voice task was dropped does not get it again.

## 0.3.43

Phone: a big video, recording or picture from a chat now plays on the phone (it loads when the person taps "Load video", and shows how far it is), and Save to phone / Download saves a big file instead of showing a bare icon: up to 100 MB in the Android app 0.3.43 (an older app still saves up to 25 MB and says so). A file that cannot be played, shown or saved says why in plain words and how to get it. Nothing is read or sent until the person taps.
Linux: when Autark can’t open your computer’s password store, it explains what to do next in plain English. Find technical details under “More…”.
Tasks: when an Ollama model is too small for a task, the task says why and offers Choose model next to Retry.
Calendars: you can now connect Google Calendar and Outlook / Microsoft 365 with one click in Settings › Calendar – Autark brings its own Google and Microsoft apps, so nobody has to create one first. While Autark's Google app is in testing, only approved test accounts can connect and Google may show a verification warning. Other users can open Settings › Calendar › Advanced › "Use your own Google app" (or the Microsoft option) to connect new calendars with their own app instead. A calendar connected with an own app earlier keeps working and keeps using it.
Calendar: agents can add a Zoom, Webex or other meeting link to a calendar event, add or remove people, and say why when they cancel (Outlook sends the reason to the invited). Google and Outlook events show a Zoom or Jitsi link the person wrote into the place or notes as the join link. On a personal Microsoft account, where Teams links cannot be made, the agent says so and uses another link.
Calls: the ChatGPT plan's live voice is on by default for every ChatGPT login (an off stays off), and a call you join in a group uses it like a 1:1. The call screen says Connected as soon as the agent talks. Free voice: the first line comes without waiting for the model's cold load, and the end summary follows the call's language after a lone greeting. A live voice's filler words stay out of the chat.
Secure mode: a held request without a stored step is skipped, not guessed.
Linux: screen tools get real window positions also when Autark was started outside the graphical login.
Privacy page: the Google user data section carries the Limited Use sentence.
Calls on the phone: the call volume is lifted while a call runs and comes back after it; one tap on the sound button switches the speaker.
Old data: a profile set aside by 0.3.29–0.3.38 can be brought back with 'Bring back all my old data' (Settings).
Models: a model that writes its tool call as text gives one plain line, not the raw text; a stopped local server says 'Not running' with one Start Ollama line on every OS.
Pictures with the Google Antigravity login are paused until its file limit is verified; transcription with it keeps working, and a used-up quota now says so for both.
Calls: the Luna gate asks once more when its answer is still missing after 2 seconds.
Files: a letter can be made as a PDF by Autark itself, and an .html file shows as a page, not as code.
Nothing from an older version has to be repaired.

## 0.3.42

GitHub: Settings › Apps › GitHub › Sign in connects GitHub in one step (a code is copied and github.com/login/device opens); no token to paste. An older pasted-token connection keeps working until the person signs in. OpenAutark is starred only after the person says yes.
Connected apps: Settings › Apps lists Miro, Netlify and Microsoft Learn; an agent asked to connect something reads the same list first.
Home Assistant and other apps on the home network (for example http://homeassistant.local:8123) connect over plain http when the person adds the address themselves in Settings › Apps.
Permissions: after the person answers a permission ask with Allow once, Always or Decline in the ask's own view, the app goes back to the chat that asked; a waiting agent points to the open ask, not to Settings.
Secure mode: a permission ask held only because of Secure mode says so on its card, with a link to Settings › Security, where you can switch to Trust AI; after the switch, the asks whose step then ran close by themselves. The first-setup button reads "Start with Trust AI".
Phone: the red recording bar says to tap ✓ Done when the code or pattern is entered, and its buttons fit small screens.
Nothing from an older version has to be repaired.

## 0.3.41

Calls: when the PC no longer holds the person's screen or camera share while they are still in the call, the share ends on their device too and a short note says so; they share again if they still want to.
Models: a detected plan login that is signed out has Sign in on its own row (first setup and Settings › Models).
Files and task notes: code blocks there have the same copy button as in chat; a refused clipboard says "Could not copy".
Keyboard shortcuts: Ctrl/Cmd+K lists them under "Keyboard shortcuts" (read-only; not on a phone).
Scheduled messages: Settings › Scheduled, a message's right-click menu (long press on a phone) has Duplicate…, which opens a copy as a new draft; nothing is scheduled until Schedule.
Nothing from an older version has to be repaired.

## 0.3.40

Several PCs: an agent with no home list is at home on all the person's own PCs and goes on on another one about a minute after its PC is gone (10 minutes during an update; quitting hands it over at once). The old stored lists are cleared once, after every own PC runs 0.3.40: I tell the person to update them all, and to name the PC again for an agent they had limited (agents.update homes).
Calls: the person can show their screen or camera (Audio, in a call; a phone has the camera only); while they do, call.look gets me a picture, and nothing is sent until I ask. Other people in the call don't see it. A live voice gets the chat from the first second, and what it was saying at hang-up stays in the chat. A failed ChatGPT voice shows one plain line; the raw reason is in the PC's log.
Free voice calls: a question the voice meets with nothing is asked once more before my own turn answers it; a follow-up lets the answer under way finish unless the person talks over it.
Pictures and speech to text also work with a Google Antigravity login (agy CLI installed on the PC); a ChatGPT plan comes first. A pay-per-use image model nobody chose now waits behind a plan login. With no ChatGPT plan and the setting on automatic, recordings can go to Google through this login.
Connected apps: Home Assistant signs in in the browser, no token; its address needs https:// unless it runs on this PC.
Tasks: the add-task box has no owner chooser; a line without a time goes to the router, a timed one stays the person's, "Give to…" changes it. The router now sees on an agent's card when its work would wait for a PC that is off.
Setup and models: a wrong Gemini, xAI or OpenRouter key reads as a rejected key. When Secure mode holds a step of mine, the refusal says so; unless the chat already says it, I tell the person once, with Settings › Security. After the person's Allow once or no, my closing words reach the chat that asked.
Linux: the main window opens on Wayland; there is no floating bubble there. An installed .deb updates itself behind the system password prompt (the person's own click; from 0.3.39 or older one last install by hand). An AppImage running without the browser sandbox says so under Settings › General with the command; it needs the person's password.
Windows: new turns wait at about 90 % memory commit.

## 0.3.39

Calls: one call system. Group chats have their own call room, the Calls page lists the rooms the person may join ("Company room" is always there, "+ New room" makes more), joining from another device no longer throws the first one out, and "Move call here" keeps the live voice. A running call stays on screen while the person moves around the app. On Android the bubble's call opens the app and starts the same call as the call button. In a free-voice call the person can talk while the answer is prepared, my work notes are not read aloud after the voice answered, and the summary covers this call only. Audio an agent sends into a call counts as that agent's. The reading voice belongs to each device: a system voice name in voice.ttsVoice is removed from settings by itself (the log says a setting is no longer known), so a person who had picked a system voice picks it once more under Settings › Models on that device; speaker numbers stay.
Tasks and chats: a wait names who owes the step first, and a finished task named in it is no wait. Nothing repairs old rows: I look at waiting tasks that kept reopening or whose wait line is wrong and set the wait again ("Name: …"). Work no AI model can run says so with a button. A new task shows the request once; a finished one stays under "Done today" while unread; my closing words still answer the chat that asked; a task with a screenshot gets an owner again.
Files: files.delete and devices.send_file treat an .asar archive as one file. A folder that an earlier version left half deleted or sent incomplete (it held an app.asar) stays so: I run the delete again, or send the folder again.
Accounts, models and apps: a model asked for by version runs as that version while it can. A plan sign-in started again reuses an entry that never signed in; extra entries an older version left stay, and a signed-out extra one goes under Settings › Models. A connected app's tool with a price noted in mcp.json counts as spending. Files and sound a connected app returns are saved.
Setup: the first start asks before it imports browser passwords. Passwords imported earlier without that question stay in the secrets catalog; they go only if the person says so.
Data: data of 0.3.3–0.3.8 (schema 91–102) opens by itself from now on. What 0.3.29–0.3.38 had already set aside is not picked up: old-profile.json in the data folder names the kept folder and its schema. Only if the person wants that data back: quit Autark, copy both folders, rename the current one away, rename the old one to the original name and start (not tried by us; work done since stays in the renamed folder, nothing is merged).
Linux: a locked or missing keyring waits on its own page. On X11, screenshots and clicks land right with several screens and 200 % scaling.
Phones: an agent can open a place or route in Google Maps on the Android phone (phone use on). The bar for recording a code says what to do, with Done and Cancel.

## 0.3.38

Accounts and setup: signed-out plan rows show their sign-in line; sign-ins are logged. Ending a Grok sign-in, quitting during sign-in or a sign-in timeout no longer closes the browser. Supported signed-in plans can answer with paid use off. A bare model name prefers a plan over a paid key, and a split says which model each part will run. New companies start with Secure mode selected and the public library unticked; existing settings stay. Setup reports unreachable keys or model servers and offers to enter them again or remove them; the tour no longer covers the greeting. Settings explains the money switch and security modes more clearly without changing the checks.
Agents: split results show each part's steps. A message sent while an agent works no longer produces a second “I had already answered” message. Agents promptly save facts learned about people and say when memory does not hold a fact. First emails and pitches say what they offer their reader; replies stay short.
Calls and dictation: in group calls, each agent uses its own voice and interrupted or stopped speech stops; taking turns remains off by default. The decision who speaks and joins no longer times out; choosing the model by name in Settings gets the same speed. Calls started from the call button on PC and phone use the live voice again instead of falling back to the free voice. Audio Port participants are heard at normal speed. Agent-only rooms no longer appear in the chat list after a call. Empty dictation says “Nothing heard” on PC and phone.
Phones: agents can inspect the phone bubble when asked, but cannot press Send, Call or end-call. The phone app needs Autark 0.3.36 or newer on the PC and says when an update is needed. Settings names the PC it changes; companies are managed on the PC.
Linux: AppImage “Try again” and “Start fresh” restart Autark.

## 0.3.37

Agents: in the desktop app, Team › Add › Agent has an optional "Home folder…" button; a project folder picked there is the
agent's home, and an agent.json in it suggests name and role. skills.install {url} installs a skill from a public GitHub
folder, a raw SKILL.md or a ZIP; only text documents are kept, scripts and tool grants never come along, and the result
names what was left out and any safety warnings.
Tasks and schedules: a schedule row shows up to three upcoming times, and "Last runs on this PC" shows up to 30 outcomes
with why a run was missed, skipped or failed (kept from this version on, per PC). A colleague's line no longer ends a
task's wait on them: it wakes me with the task, which stays waiting until I move it. A task the router cannot place now
reaches the manager with the reason and the closest fit.
Messages: a line sent while my turn is starting reaches that turn, and counts as read only once the model got it.
Accounts and setup: "Open sign-in page" again gives a fresh 5 minutes, and a sign-in that ran out says so and offers
"Start again". When a key billed per use is the only AI, setup and the Tasks page ask whether Autark may use it. A synced
Claude or Codex plan installs its missing program itself, and Settings › Models says why an account's check fails. A
refused Google sign-in says why and what to do. Setup's last card names the model the Manager answers with.
Phones: a phone on the tunnel goes back to the direct line by itself, local network first; the port is opened on the
router the PC really uses, and the log says why when it cannot. The daily log counts each phone's direct and tunnel
minutes.
Calls: with several agents, a name or "everyone" decides at once and the pick follows the newest sentence;
calls.floor.mode stays off by default. The log names the voice engine a call opened.
Linux: releases also carry autark-linux-x64.deb (on GitHub, not on the download page, not yet tried on a real desktop). A
.deb install offers a new version as a download instead of installing it, and moves an older terminal install's menu entry
aside. The keyring page has a "Try again" button.
Memory: hints and automatic notes read a go-ahead more exactly – questions, conditions and negations are none, German
phrasings count, and an OK from another chat grounds nothing.

What an older version may have left behind: a task may stand open although the colleague it waited on only wrote
"later" – look at open tasks with an "Open again" line and set the wait again where the answer is still missing. A PC with
only a paid key and paid use off may never have answered: the Tasks page now says so with Allow, which is the person's
choice.

## 0.3.36

Calls: a call leaves one item in its chat (summary, "Transcript"); call lines are no chat rows, unread marks, previews or
pushes, but I read them as before. The call screen has Mute, Audio, End and a voice switch; there is no Stop button,
saying "Stop" still stops the work. The Calls tab has one entry per chat. A live voice that cannot start says why in the
call. Free voice also speaks on a PC without system voices, and speech during an answer is kept. A turn-taking floor for
several agents in one call exists behind calls.floor.mode, which is off.
Parts: ai.partsAtOnce (Settings › AI, 1–100, default 8) says how many parts run at once. The standing text on parts is
new, and in Settings › AI the company adds its own lines to how its agents work (text company-how). My live context shows what my parts said since my last turn, and a
part sees what its other parts said. models.list shows an Artificial Analysis index and our own practice notes.
Tasks: nobody named means Autark picks the owner and says why; unsure goes to the space's lead, else the personal
manager. tasks.add and tasks.update with for "team" answer that pick as routed. No agent is a fixed default owner. Every
few hours a cheap model writes <data>/company-picture.md (who is on what), on a plan or local model only; 1:1 chats and
groups that not every agent is in stay out.
Phones: work on a phone goes through phone.* with phone use on, including state, install, settings and app list. adb,
fastboot and scrcpy from a shell are refused where Autark sees them.
Messages: a dictated message carries the mark ⟦Diktat⟧.
Accounts: Grok Build plan login; Kimi Code installs with a button; local Ollama models get a context window that fits the
prompt (extra autark-ctx/… entries in `ollama list` are Autark's and copy no weights).
Memory: a turn that waits for memory starts by itself when it is back; Autark first frees its own (idle engines, hidden
tabs). A long wait shows on the live line and as a Memory line in STATUS.md.
Smaller changes: PDFs show whole in the app; failed file writes say why; the approval notice's Open shows the buttons;
Windows helpers open no console window; an agent that restarts itself more than 30 times in 10 minutes pauses its
automatic restarts for 10 minutes; first setup has a language choice, a shorter greeting and no video over step 1.

Memory hints and automatic notes state a go-ahead only when a person's own words or the cited note say so; a status
line ("wait ended", "open again") or a colleague's reply is none. A transcript that is only a login's name counts as no
speech. The phone app talks only to a PC on 0.3.35 or newer.

What an older version may have left behind: an automatic memory note may claim an OK nobody gave – check such a note
against the person's own words before acting on it.

## 0.3.35

Calls are rebuilt: a call sheet, a Calls page, an in-call screen with mute, Stop and hang-up, an incoming card, a call
pill, and a call card with the transcript in the chat afterwards. "Stop" (or "Stopp") said in a call stops the agents'
work at once; a question that starts with "Warte"/"wait" no longer does. After a stop the voice answers one word,
"Stopped." ("Gestoppt."); on a caller's or an app's line it never claims to stop the work. When the person hangs up right
after speaking, the voice still waits up to 2.5 s for those last words and they reach the agent like any line. The Audio
Port says when a plan login already carries its 2 calls. chat.call rings the devices I pick, with sound or
display only; call.invite rings a colleague by name, call.leave leaves. Settings › Calls sets per device whether it rings
with sound, shows the call only or never rings, and at night it shows the call only. Live voice with a ChatGPT plan is
one switch at the Codex account in Settings › Models ("Live voice with my ChatGPT plan"), off by default and unofficial;
without it a call uses the free voice, or a realtime API key when paid use is on.
Google plan: Settings › Models › "Google plan" installs Google Antigravity when it is missing and opens Google's sign-in
for a personal Google account (one per PC); Google Workspace accounts run through the Gemini CLI, several side by side,
each with its own home. A used-up daily quota rests that account (or model) until midnight Pacific and the next one
takes over.
Smaller changes: Keenable web search; companies open side by side (the window stays open, every company in the taskbar
jump list, dock menu and tray); after a start that set older data aside, what still means the same (memory notes,
shared skills, theme, defaults, secrets this key still opens) is taken over once and the person is asked before an agent
tries the rest (<data>/old-data/REPORT.md); Settings › Models names the login of each account row and a removed login
stays removed; Back from a task returns to where it was opened; phone sync asks a waking page again at once; a connector
for a closed local app says "not running" instead of failing; the Windows update helper never starts a missing installer
and starts the installed version again; security updates for ws, tar, dompurify and cross-spawn.

What an older version may have left behind: nothing to repair. Calls need a device setting before a ring test: in
Settings › Calls, a PC or phone that should stay quiet gets "Display only".

## 0.3.34

A new standard agent prompt: one "How I work" for every agent in a clearer order (getting it done, how my mind works,
working for the person, writing, then leading or doing my part), each rule once; the SYSTEM.md's own parts (role, what I
have here) now come before it. Agents find out first, write fewer and shorter lines, and answer a reported bug with what
they found and did instead of an apology.
Input secrets: private input that is not text – a lock pattern, a tap-only keypad, a signature drawn with the mouse – is
recorded once by the person on their own device (phone.record_input through the phone's Autark app, computer.record_input
on a Windows PC) and kept as an encrypted catalog secret of kind input-sequence. Agents replay it by its handle
(phone.enter_input, computer.enter_input) without ever seeing it; before touching anything the screen or window is
checked against the recording, and a different layout, size or app is refused with "Nothing was touched". A replay that
changed nothing marks the secret "check needed" until the person allows one more try. Phone recordings need the website
Android app 0.3.34 and replay only on the phone they were recorded on.
Smaller changes: the feedback form attaches any file (a log, a PDF), not only photos, and reports are sealed for the
team's new key; the media list shows real thumbnails and a poster frame for videos; on the phone a message is swiped to
reply; devices.send_file goes on from where it stopped after a dropped link (sha256 checked); a linked PC counts as back
only after its link stayed up for a minute, so a flapping link no longer wakes every agent; a hung side-browser tab
restarts itself with its sign-ins kept; a plan refused for a payment problem switches itself off with a billing hold and
one to-do; Settings › Models lists accounts in the router's order, shows which one runs and which are switched off
(accounts.update); knowledge.find shows public skills only for work queries, with a higher bar; the mail connector
retries a refused login and falls back to LOGIN before it asks for a new sign-in (apps.reconnect); a Codex account whose
code-mode host is full restarts its process; chat.send posts a line and confirms it.

What an older version may have left behind: nothing to repair. A mailbox that already says 'signin' from an older
version can be tried again with apps.reconnect and its id before the person is asked to sign in.

## 0.3.33

Phone steps are calmer and safer. phone.wait (and phone.say with waitFor) waits for a screen condition – a text, an app
in front, a screen change – without relaunching the app that is in front, and phone.open no longer restarts an app
that is already open. A phone whose Autark app has phone use on goes through the app even when it is also reachable
over ADB, so the "agent uses your phone" bubble always shows, with Pause and X, and no longer flickers. For a sign-in
code, agents first look for an authenticator key stored in the secrets catalog before they ask for the phone, and
browser.save_totp never overwrites a stored key.
Agents write fewer lines: a person's group line that names no one is nobody's own, so only a <chat> block reaches the
group (no closing-words "not me"); a block is held once when others wrote there since the turn began; a new live
section "## Told the person lately" shows colleagues' recent lines to the person; the chat's lead gets one nudge after
5 minutes if no agent answered; and a reported bug gets what was found and done, no apology.

What an older version may have left behind: nothing to repair. Through the Autark app, waiting needs the website Android
app 0.3.33 (an older one answers that it needs a newer build); update the PC first, then its phones.

## 0.3.32

The website Android app (Android 0.3.32) can let agents list, copy from and copy to the phone's shared storage over the
Autark link, without a cable or ADB. The person turns it on once on the phone (Settings › Devices › Shared files, with
biometrics and Android's file permission); agents use phone.files on the PC the phone is linked to. A copy that is cut
off resumes with the same call and is checked by SHA-256. The Play build does not carry this permission.

What an older version may have left behind: nothing. A phone on an older Android app has no shared-file access; update the
PC first, then the phone.
## 0.3.31

The repair screen no longer leaves only Try Again. When this version cannot open a company's data, it names the exact
Autark version that can, offers an export of the data, and offers a confirmed fresh start that renames the old folder
to "<name>-old-<UTC time>" beside it and keeps it. New agent turns wait while free memory is low instead of starting
another engine (Settings › General). Quiet agent lines show as normal chat bubbles. Phone sync retries a stalled
link-up once the phone's page is ready (Android 0.3.31). On a Developer ID signed Mac, Autark copies its old Keychain
item once to the Autark name, so the repeated Keychain password prompt stops; Mac updates come from the signed,
notarized build. The retired product name is gone from texts; old folders and installs keep working.

What an older version may have left behind:
- A folder "<name>-old-<UTC time>" beside a company folder is data a fresh start or an old-data start set aside. Check:
  the first-run line or `old-profile.json` in the company folder names it. Keep it; do not delete it or move it back by
  hand. To recover something from it, use the export or the version the repair screen names.
- On a Mac, one more Keychain prompt during the first start of 0.3.31 can name the old item. That is the one-time copy.
  Answer it in the macOS dialog with Allow. If it repeats on every start, report the exact prompt text and version; do
  not delete Keychain items or reset the profile.
- If turns seem to wait without a reason, check free memory and the limit in Settings › General before changing it.

## 0.3.30

Autark keeps the current Company ID when the system keychain is slow during startup. It retries the stored key instead
of generating a replacement. Opening a pairing QR or trying to pair again can retry loading the same key.

If a device still shows an older Company ID after reconnecting, check the IDs before pairing it again. Keep the existing
profile and backups. Do not generate a new Company ID just to clear a temporary keychain error.

## 0.3.29

The first-run window explains what Autark does and lets you choose its access mode. On Windows, the desktop broker
shows when it belongs to another Windows account rather than offering a second setup. Autark can also use another
installed Bash when Windows blocks Git Bash. Phone sync retries when its link is not ready, and Android removes stale
partial download files.

If the desktop broker belongs to another Windows account, do not set it up again from this account. Use the existing
owner or the documented administrator/uninstall path. If the repair screen reports a failed database migration,
preserve the original data and backups; do not delete the profile or change its schema version by hand.

## 0.3.28

Leaner sync between PCs and phones ("Schlank"): link protocol 3. People and devices get short numbers; chats, tasks,
messages, agents and people keep their ids. A first sync between two PCs of one company compares checksums instead of
sending everything. One company spans all its PCs; project folders and browser logins sync. The phone reads only its
own storage, works without WebRTC (smaller APK), saves files over the link and resumes a large download after a short
break. Re-pairing a phone offers to replace its old entry. An employee's PC switches into the employer's company on its
first sync. Also: scheduled scripts post as their own "Automatic" member (`wf sender`), and `agents.list` with
`includeArchived` names `archivedAt`.

What an older version may have left behind:
- An older phone app gets no data from a 0.3.28 PC, and a 0.3.28 phone hears "please update" from an older PC. Shows as
  a paired phone that stays empty or a PC named "update" in the device list. Check: Settings › Devices, the version of
  each device. Fix: update the PC first, then its phones (Android 0.3.28, website shell). Nothing in the database needs
  repairing.
- Old device rows from reinstalls without Forget stay in the list. Check: several rows with the same name, only one seen
  lately. Fix: Settings › Devices › "Remove devices not seen for 30 days", or re-pair and accept "Replace the old …".
- A removed folder of an archived agent no longer comes back after an update; one that came back earlier can be removed.

## 0.3.27

Masking: the agent's device list shows whether a PC can be woken, not its wake helper's key. Named agent sessions use
the tool instead of the device-list RPC; an unbound CLI gets the list without the wake key. The person's desktop and
paired devices can still wake PCs. The runtime also masks its private wake key from the database, before a wake file
exists.

The own browser keeps a slow payment frame from lifting the masks of other frames. Both browsers mask password and
payment values they observe, also when a page repeats them in extracted text, console messages or network output.
The side browser paints over sensitive fields before handing out a screenshot and covers frames it cannot inspect.
Ambiguous short PIN or CVC matches near a label are masked without naming a secret. Clearly assigned values are still
masked under their name.

Limits: these masks protect against accidental disclosure, not arbitrary page scripts. Browser eval is not a sandbox;
values that never reach a recognised field, values not observed before the field goes away, and transformed copies
may still show. Engine-native file tools that do not pass through Autark's output redactor are not covered. The update
does not rewrite old transcripts.

Agent tools: a tool call no longer ends in "ECONNRESET: The socket connection was closed unexpectedly" when Autark is
busy for a few seconds – such a call never ran. The tool connection on this PC now closes after every reply
(`Connection: close`) instead of idling until a timer cuts it under the next call. Nothing to repair.

Paid fallback: with `routing.allowPaidFallback` off, Autark does not automatically start work on a pay-per-use key.
It tries an eligible included plan or local model instead, or explains why work is waiting. Testing an account that
can incur a fee requires approval for that test alone. A stored key or pinned model is not approval. A plan starts only when its latest quota reading
shows included quota left; a key that can also spend paid credits stays locked. Gemini CLI, GitHub Copilot and Kimi cannot start automatically without a reliable included-quota reading.

A native provider may bill extra usage even on the first call if the quota reading is stale, and a request already in
progress may cross onto extra usage before Autark receives new quota data. This switch cannot guarantee a spending cap; set spending or overage limits with the provider.
To avoid all paid extra usage, turn off Usage credits at claude.ai → Settings → Usage (web only). For ChatGPT/Codex, turn off auto-reload and buy no credits in Settings → Usage (Usage & Billing in Codex); existing credits are used automatically after the plan allowance. Business/Enterprise admins can set the overage limit to 0 in Admin Console → Billing.

Session rebuild checks no longer look up every hidden tool call one at a time; a trim that cannot pay does not assemble
the notice. The optional warm trim reads a long ledger on a separate read-only connection, so it no longer holds up
the runtime at a turn's start; any write meanwhile drops that read and the trim waits for a later turn (`runtime.log`:
"ledger trim deferred"). Cold turns after an hour's rest, a window overflow and an engine switch still read
synchronously. No schema change, nothing to repair.

Phones (Android): a PC on 0.3.27 answers "Forget this phone" before it closes the phone's connections, so the phone no
longer says "Your PC did not confirm it" when the PC did remove it. The "This phone was removed" screen leads on to
another company the phone is still paired with. The bubble sends a draft the way the Tasks field does; on a 0.3.27
phone this needs a PC that has this update too – with an older PC the phone shows "Not sent – update Autark. Your
draft is kept." Plus › Paste picture from clipboard attaches the phone's clipboard picture like a photo, and a call the
PC ended while the phone was away ends on the phone too. Phone use: the status stays honest when the connection drops,
the phone reconnects by itself after two minutes without any sign from its PC, and a notice or call the PC sends right
after the phone connects is no longer lost. Nothing to repair; update the PC before or together with its phones.

## 0.3.26

Pointer: the pointer now moves like a hand by default, on paths derived from recorded hand movement, with drags held
along the path and wheel turns as a series of impulses. Settings › General › Pointer speed (`pointer.pace`, 0.25–4)
sets the tempo; unset, browsers run at 1.0 and computer use at 0.5. An act in the person's side browser starts no new
step after 35 s and returns which steps ran (`timeUp`), and the runtime waits up to 120 s for it; once a submit step
ran in a batch that stopped later, its effect is reported as unknown, not failed, so nothing is sent twice.

Phones (Android): "Forget this phone" removes the company from the phone, asks its PC to take the phone's token back
and clears the page storage; it finishes at the next start if the app ended half way, and forgets locally even when no
PC answers. A download that broke off resumes where it stopped; a file that cannot be saved says so. Narrow screens
(about 270 px) show the pairing, update and feedback-video lines whole; the bubble shows which chat a line goes to, and
the phone-use bar is readable and honest about "Offline". The silent update only runs where Android allows it.

Nothing needs repair on an older install. Check that a phone app on 0.3.26 reaches a PC on 0.3.25 over the relay.

## 0.3.25

Chat blocks: text an agent wrote mid-turn that comes back only as the API's summary is told to the running turn, once
per attempt, else to the next turn, so a lost block is written again in the final text; nothing is ever posted from a
summary. A turn that did not end done keeps its delivery notes for the next one, a block cut off mid-way included, and
a done turn without any text while a person's line awaits it tells the next turn. A to-do step that fails after the
send is logged instead of told as a block that did not arrive. Secrets: a short value such as a CVC or PIN is masked
only where it stands as the value of its label; numbers near it, as in a numbered list, stay readable.

Phones (Android): after its own new sign-in at the relay the phone keeps its pause for a PC whose tunnel keeps
dropping, instead of reopening it within half a second and loading the page again each time. The phone logs under
AutarkRelay how long its relay connection and channel lived and why they ended; the PC logs the phone at the meeting
server.

Nothing needs repair on an older install. Check that a phone app on 0.3.25 reaches a PC on 0.3.24 over the relay.

## 0.3.24

Agents can be paused: the team menu offers Pause and Resume, and agents.update takes the status 'paused' or 'idle'. A
running turn ends normally; a paused agent starts no new turn, and its waiting work starts again after Resume. Chat
blocks: a to= without straight quotes is told to the agent instead of dropped, a block that failed is posted when the
agent writes it again (chats it already reached do not get it twice), and one chat that fails no longer keeps a block
from its other chats. Two bold ticks show on an own line once an agent had it in a model call. Each company keeps its
own peer port; a dial meant for another company is refused. On macOS only one bubble runs per person, held by a lock
the system frees on quit or crash. On Linux the fixed-key fallback of safeStorage is refused without a keyring, and
secrets stored with it are encrypted again with the keyring at the next start.

Phones (Android): a dictation take that could not be transcribed stays in the draft as audio instead of being lost;
"Include phone audio" lets dictation hear other apps besides the microphone. A picture from the keyboard's clipboard
row attaches in the chat. A line sent offline goes by itself, once, when the PC is back. The bubble's first Send with
the keyboard open takes its screenshot, and the send button stays in place while the panel grows. The connection
waits longer for a PC that hangs for seconds, and a tunnel that dies right after opening backs off. The pairing code
level and "Connect to your PC" scroll and fit large display sizes; the browser sheet no longer covers its tabs.

Nothing needs repair on an older install. On Linux, check after the first start that secrets still open. Check that a phone app on 0.3.24 reaches a PC on 0.3.23.

## 0.3.23

Agents get the CPU they wait on: the supervisor no longer starts engine CLIs, probes, MCP servers and the computer helper
below the commands agents run, so an emulator an agent starts next to them cannot starve every turn any more. Both
standard prompts and the chats skill now say that an agent's closing words reach nobody once it wrote a block; an open
chat catches up a line its event missed, like the chats of the list. Mask: runtime owner tokens and wake keys are masked
in every tool output. Deleting: files.delete (literal paths, dry run, kept company, profile and app data) and a check
before shell.exec stop a recursive delete that would hit the data folders; the engines of Claude Code and Codex run
without a shell of their own, so that check covers them. On Windows a slim native wake helper (AutarkWakeHelper.exe,
under 20 MB idle) replaces the Node helper that keeps "wake while closed" alive; Mac and Linux keep theirs.

Phones: the connection text names the real way (directly, through the meeting server, or partly) instead of always
"directly device to device"; the feedback video no longer starts by itself on a phone, the "How feedback works" link
stays. The phone's status line sits in the page flow and wraps instead of covering the day strip; the calendar note sits
at the left and the task detail uses the full height. The Android app checks its stored interface files at start and
falls back to the bundled interface when one differs. The iPhone app takes the first open channel in the phone's order
like Android; its TestFlight way needs no registered device, and the App Store build ships its interface. A phone's start
notice reads "Reinstalled X" after an app.install of the same version that ended cleanly, not "did not install".

Nothing needs repair on an older install. Check that a phone app on 0.3.23 reaches a PC on 0.3.21 or newer.

## 0.3.22

The Android and iPhone apps now carry their own interface. The page opens from the app's own files, starts without a PC
and takes only data from the PC. A newer interface arrives as a signed list (ui.json under the active key or its reserve)
from the versioned release and is fetched file by file. The PC picker and the offline cover are gone; the link retries
by itself and says "Update Autark on <PC>" when a PC is older than the interface needs (0.3.21 or newer). A PC that is
off reads "This PC is not online right now" instead of the meeting server's raw codes.

Android: phone use works behind a dark screen (phone.key wakeup turns the screen on, the lock stays; below Android 14
with a wake lock); phone.swipe takes points for a lock pattern; each phone step answers within its limit. The Bubble
sends its words without a screenshot on Android 8-10 and says so, the keyboard comes on Android 10, the dot lies at the
side edge while the Autark app is in front, and a finished run shows a short "fertig mit dem Handy". A long press uses
Android's own text selection. The website APK asks once for the battery exemption.

Tasks: stuck work is told up the chain (manager after a day, the head above after three), linked checklist items and
"Waiting on you" cards, the calendar at 360 px, and the phone's Tasks page shows age, checklist and dated waits.
tasks.list shows a quest's next note. Calls: an AI voice notice, a Supertonic steps setting and the first piece at the
first comma. media.speak has its own Speech route apart from the Voice setting. Standard prompt texts follow the task
system's first wave.

Nothing needs repair on an older install. Check that a phone app on 0.3.22 reaches a PC on 0.3.21 or newer; an older
PC answers "Update Autark".

## 0.3.21

Tasks show when they were created and when they stopped moving. A task can carry a checklist, and creating a
similar task shows a suggestion without blocking it. Calendar and the regular Tasks view both stay. Old Android
shortcuts and notices for the former day page open Tasks. The Android QR scanner opens the system image chooser instead of
requesting access to recent photos.

The chat composer shows Auto without guessing a model name. A manual pick is a hint for one outgoing message;
the next starts on Auto. Change an agent's standing model on its own page. On Android, with the matching PC
update, the Bubble sends to the last chat you opened, with the screen capture when available, instead of creating
a task. The reply appears in the chat. Earlier Bubble to-dos are not moved automatically; leave them unless you can
confirm they are finished or duplicates.

On Windows, the updater can recover once a drained app hangs on quit. The move *from* 0.3.20 can still hit the old
quit behavior. If an update seemed to finish but the app still reports 0.3.20, check its version again before
reporting success. After saving work, use the signed installer if retrying from the app does not work. Confirm the
installed version and run the bundled broker's install.ps1 with -Check; do not reinstall or restart while a turn is
using that same runtime.

A company already in Secure mode with its web switch set to all sites moves once to chosen sites. An agent may now
ask the person for a site it previously opened without asking. This is expected. Check Settings > Security > Web;
keep that setting unless the person wants a different scope. Trust AI is not changed by this migration.

## 0.3.20

What changed: the left rail's destinations follow an order the person sets (drag, Alt+Arrow or the right-click menu;
kept in settings.preferences.navOrder, so it holds on their PCs and the phone tabs follow it), and its plan badges
show every plan, scrolling with a soft edge when they do not all fit. A CSV or TSV opens in the File tab as a table
to read. Model setup shows the e-mail addresses of plan logins masked. A wait that names a colleague hands the task
back to its owner and wakes them. shell.exec ends at a total limit of 3600 s however often a review extends it, and
secrets.import takes a long client id and names every entry it leaves out with its reason. After a Codex or Claude
Code update to a version not on the verified list, the runtime log warns that sessions start anew after a restart.
Nothing of this leaves data behind on an older install that needs a check or a fix.

## 0.3.19

What changed: on Windows the desktop broker's check at each start really runs now. Up to 0.3.18 it started
Windows PowerShell without a console, which ended at once without running install.ps1, and main.log still said
"desktop broker setup: installed and running" – so a new broker that came with an update never replaced the old one and
no Windows prompt asked for it. Now the check runs hidden, an update of the broker asks Windows once at the first start
of this version, and "installed" is only written once `install.ps1 -Check` confirms the current broker is running;
otherwise the setup counts as failed with the check's exit code. A PSModulePath inherited from PowerShell 7 no longer
reaches the script, so it no longer fails with "Get-FileHash is not recognized".

**An outdated desktop broker behind "installed and running".** Shows as: after an update, main.log says the broker
setup is installed and running, but the service still runs an older image, or the secure desktop (lock screen, Windows
prompts) is out of reach. I check: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File
"%LOCALAPPDATA%\Programs\Autark\resources\app.asar.unpacked\resources\broker\install.ps1" -Check` – exit 0 is
current, exit 2 outdated or missing; main.log's line after "desktop broker reconciliation started" at this version's
first start. I fix it: at the first start of this version a Windows prompt asks once for the broker and I answer it
with Yes (or ask the person where I may not); where it got no Yes, a run of the same install.ps1 without -Check
asks again.

Wake while closed (owner 23.11.2026: Wake did nothing after Autark was ended in Task Manager): Wake from my phone or
another PC and scheduled work now reach an Autark that is closed, also after a hard end. The app keeps
<data>/wake.json current while it runs (not only at a quit), and on Windows registers its wake helper with the desktop
broker (`%LOCALAPPDATA%\AutarkDesktopBroker\wakers\<key>.json`). The broker service starts that helper – the same
Autark.exe as Node, as the person in their session – whenever neither the app nor a helper runs. The helper starts the
app on a signed wake, or for work that comes due after the app was closed (not within 5 minutes of it). It never
restarts a closed app on its own. Settings › Devices › Connection › "Wake while closed" (devices.wakeHelper, default on)
switches it off. On macOS and Linux the helper still starts only after a quit from the app.

**Wake does nothing although the app is closed.** Shows as: the PC is "Not reachable" and Wake answers that it is not
waiting at the meeting server. I check: `devices.wakeHelper` is not false; <data>\wake.json exists; a registration
file is in `%LOCALAPPDATA%\AutarkDesktopBroker\wakers`; `install.ps1 -Check` exits 0 (an old broker has no waker);
%ProgramData%\AutarkDesktopBroker\broker.log has "waker … started helper" or names why not (no_wake_file, updating,
installer, another user at the console); <data>\logs\sleeper.log says "waiting for a wake". I fix it: the broker
first (see above), then start the app once – it writes both files.

A signed-out model account (owner 23.11.2026: "Sign in to Claude Code 2 again · from Former member" on the phone, while
that plan was only at its weekly limit): the sign-in is first work for the personal manager – else any manager, a
computer-mode agent, else the first active agent –, who signs it in with the stored login and the phone's authenticator
and gives the person a to-do only for a step only they can do. Accounts at their limit or cooling count as signed in:
they no longer make "No other model account can run the team", a stale sign-out report for an account that is signed
in again creates nothing, and the work closes once the account is signed in again, also while it is at its limit. The
app's own to-dos show "from Autark".

**A sign-in to-do for the person although other accounts run.** Shows as: "Sign in to … again" among the person's Tasks,
"No other model account can run the team". I check: app.status for the account and the others; the to-do's notes. I fix
it: if the account is signed in, I close the to-do; if not, I sign it in myself (accounts.sign_in) and tell the person
only what only they can do.

Settings › Models names a Claude plan as Anthropic does today: Max with 20× usage is the "Ultra plan" (Claude Code reports it as
subscriptionType "max" with planTier "max_20x"). Under each Claude plan's extra-usage switch there is a second way past its
limit: "Monthly API credits of this plan" (Max, Ultra and Team include API credits every month – a Console organization
linked at claude.ai › Settings › Billing › API credits, spent with its API keys, refilled monthly, nothing billed once used
up), or "API key as reserve" for a plan without them. A key pasted there goes straight into the encrypted catalog as the
Anthropic key account "<plan> · API credits" and is never shown again; with monthly credits it runs like a plan once the
plans run out, before any paid key – the order of before, no second purse. "Let the AI set it up" gives the personal
manager a to-do to link the organization, store a key with browser.save_secret and enter it.

**A Claude plan that is out of quota although its API credits are set.** Shows as: agents wait for a plan's reset, while
Settings › Models shows "Key stored ✓". I check: the account "<plan> · API credits" is on and its plan credits are on;
whether its last turn said the credit balance is too low (then it waits a day). I fix it: if the organization was never
linked at claude.ai › Settings › Billing › API credits, I link it – else the person tops it up or waits for the month.

The Tasks page has a day line under its title (owner 23.11.2026): ‹ the days as circles ›, today marked; a tap shows
that day's lines (a past day only to read) with a "Today" button back, a button opens a small month, two symbols switch
between Tasks and Calendar, "Next" shows the coming appointments (a run of close ones all of them), and view and day
stay when you go to the chats and back. On a phone every control of the line is a full finger's size.

Claude Code and Codex agents run commands only through Autark's masked shell (owner 18.11.2026: a Stripe live key that
a command printed in Claude Code's own Bash reached the model provider). An agent turn on Claude Code no longer gets the
Bash or PowerShell tool; a Codex agent thread opens, resumes and forks with its own shells off (shell_tool, unified_exec,
shell_snapshot, shell_zsh_fork, js_repl). Commands go through shell.exec, whose output is masked before the model, the
run journal and the chat see it: a value from the secrets catalog as its secret:// handle, a key by its shape (Stripe,
GitHub, JWT, private key …) as ‹secret:…›. A command that times out, is stopped or loses a pipe returns "[command
output withheld]" instead of a part that could end in the middle of a value, and the timeout review sees only how much
it printed, no longer the output or the command. A pipe that prints more than 512 KB keeps its start and its end (where
a build's error stands), each masked whole and cut by a 48 KB margin where the middle was left out, so no piece of a
value that cut split shows; what the model sees stays within 64 KB. A rebuilt session leaves out native shell calls
and Codex script calls from before 0.3.19 with a one-line note; Codex scripts run under the masked shell carry a mark
in the journal and are replayed as before.
A native session resumes after a restart only when Autark wrote it last: at the end of each turn, fork, revert and
rebuild this PC notes the session's transcript (its exact size and the hash of its tail) with the masking and CLI
version (table managed_paths, never synced). When anything differs – the transcript grew, a restart cut a turn,
Claude Code older than 2.1.303, a Codex other than 0.167.0-alpha.3.2, 0.171.0-alpha.13, 0.171.0 or 0.172.0 – the session starts anew from the filtered
history (one cold turn, nothing lost), and a fold planned on it is dropped instead of failing.
What is not masked: Claude Code's own Read, Grep, Glob and WebSearch results and Codex's apply_patch diffs still reach
the provider as the CLI sends them and stay in the native transcript – a key in a file an agent opens with Read is
seen by the provider. A secret saved to the catalog later is not masked in transcripts written before it. The mark
says only that Autark wrote a session last, not that it holds no secret.

**A Claude or Codex session starts cold after each restart.** Shows as: the first turn after a restart rebuilds the
session (run journal: a note with sessionRenewed "managed-shell"), every time. I check: `claude --version` of the CLI
Autark runs is 2.1.303 or later, or `codex --version` is 0.167.0-alpha.3.2, 0.171.0-alpha.13, 0.171.0 or 0.172.0; the session's row in the table
managed_paths of the data database is 'ready', not 'pending' (a turn the restart cut); nothing but Autark writes to
that transcript. I fix it: a cold first turn after
an update of Claude Code or Codex is expected until Autark lists the new version; a lasting 'pending' row comes from
turns that end with the runtime – the next turn that ends normally seals the session again.

Fewer Claude Code starts in the background: while agents work, Autark reads each Claude plan's limits every minute,
and each reading started two Claude Code processes (`auth status` and a short probe) – on a PC with three plans the
most frequent program starts of the app. A reading now starts only the probe while the plan's last `auth status`
said signed in less than 10 minutes ago and the probe reads the limits through that sign-in; a probe without limits,
or one that reads another e-mail or plan (a switch to Free shows at the next reading), asks `auth status` as before; only
a switch between Max and Ultra, which the probe cannot tell apart, shows up to 10 minutes later. A sign-in, a new
connection or the quota details opened by the person always ask it. And while agents work, only the plan each engine
takes next and a plan a turn runs on are read every minute (Codex: every 15 s); plans in reserve are read every 5 minutes
and show as stale only after 7 – a plan that comes to the front because the one before it ran out is read at once. The
quota details the person opens still read every plan. Nothing to put right.

Known limitation on Linux (not new): where no Secret Service runs (no gnome-keyring or KWallet), secrets are kept
with Chromium's built-in default key instead of a key of the person's keyring, and Autark shows no repair page for it.

**Secrets on Linux without a keyring.** Shows as: nothing in the app; on Linux, `secret-tool` or a keyring app finds no
Secret Service. I check: whether gnome-keyring or KWallet runs in the person's session. I fix it: the person installs
gnome-keyring or KWallet and signs in again; secrets saved after that are kept with the keyring's key.

## 0.3.18

What changed: linked PCs and phones keep each other current by themselves – a message a shaky connection lost arrives
within two minutes, and once from the start after either PC changes version. Who works where travels as a pulse of a few
characters and leaves the live bar within seconds when it stops; a context fold shows there as "Folding its context".
Every window and phone notices a dead connection by itself and loads everything again. Settings no longer get lost
between PCs on different versions. Codex keeps itself current like Claude Code, so a provider's new models appear by
themselves. Card numbers and other secrets on web pages and in screen readings are masked by their label and their
grouping now, not only in their exact stored form. On an employee's PC the company's name and the person's name come from
the company every time the link is up. Settings › Security offers two modes: Trust AI mode – the open system of
before, which every existing PC keeps, so agents still operate the lock screen and Windows prompts themselves – and
Secure mode, which closes capabilities behind switches and asks the person; it is only ever on when the person chooses
it. After each version change the personal manager wakes with these notes and checks the company.

**Secure mode on without the person choosing it.** Shows as: Settings › Security shows Secure mode, or agents are asked
for steps they did freely before, although nobody switched it. I check: the security section of settings.json and the
chats for the person's word on it. I fix it: nothing on my own – I tell the person in one line which mode is on and
that Trust AI mode is the one this PC had before; the person switches.

**A card number in plain digits in our notes.** Shows as: before this version a card number could reach an agent in plain
digits when a page or a form showed it grouped ("4111 1111 …") or as a field's value; an agent may have written it into a
memory note, a file or a chat line, or written itself a workaround such as "no screenshot while a card form is open".
I check: memory.browse, files.search and chat.search across our company for groups of digits that form a card number,
and for such workaround notes. I fix it: the digits become the secret's ID (secrets.list names it), a line of mine I edit
with chat.edit, a note I rewrite, and a workaround note I delete – the masking does that job now.

**The newest ChatGPT models missing.** Shows as: models.list lacks the newest GPT models of a ChatGPT plan. I check:
which Codex this PC runs – a copy under %LOCALAPPDATA%\OpenAI\Codex\bin\ (or inside Codex.app on a Mac) belongs to the
Codex desktop app. I fix it: a Codex from its installer or from npm updates itself within a few hours of this start, and
the models follow; the Codex desktop app's own copy updates only when that app is opened, so there I tell the person in
one line that opening the Codex app once brings the new models.

**"company-2" or a PC's name instead of our company's name on an employee's PC.** Shows as: on a PC that joined our
company as an employee, the company menu names the company after its folder or after one of our PCs. I check:
devices.list – each employee PC's caps.version. I fix it: an employee PC on this version takes our name and its person's
name from us by itself within two minutes; to the person of one that still runs an older version I say in one line that
updating Autark there puts it right.

## 0.3.17

- Windows: Opt in to signing in after a restart using a password from the
  secrets catalog. No password is stored or used unless you enable the
  feature. The broker stops retrying after a rejected password or repeated
  failures. The screen locks by default once Autark starts.
- Development: Standard runtime tests use loopback instead of LAN
  listeners. Real WebRTC and Windows TCP checks still run explicitly in CI.
