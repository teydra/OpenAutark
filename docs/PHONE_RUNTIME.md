# Autark on a phone alone

Asked by the owner on 22 Dec 2026: agents should work completely on the phone, Android and iPhone, with no PC at all – several side
by side, with Claude Code, Codex, API keys, a shell and git; if the phone lacks something, Autark brings its own Linux along.

This page is the decision, what it rests on, and the way there. Numbers are measured by `.github/workflows/phone-pc.yml` unless a
source is named; what nobody has measured yet says so.

## The answer

| | Without a PC | How |
| --- | --- | --- |
| **Android** | **Yes, all of it** | Autark's own runtime – the same one that runs on worker PCs – runs inside the app, in a small Linux the app brings along. Agents have files, a shell and git there; Claude Code runs there too. |
| **iPhone** | **Not on the iPhone itself; a home beside it, and the iPhone is its screen** | iOS lets an app start no program, so no Claude Code, and it stops an app that nobody uses, so no agent there can wake for a task or a message. The company lives on an Android phone or a small Linux server instead ("iPhone: the company on …"; the Android home is built and not yet tried with an iPhone, the server is not built). A prototype was built for Apple's simulator: API-key agents with a small shell and git inside an iPhone app while it is open; no real iPhone was used. What it showed, and why it is not built into Autark, stands under "iPhone, plainly". |

Three stages are built, in the app from the website. A switch, off by default, makes the phone one of the person's PCs ("The switch"
below). A phone can host companies without a separate PC ("A company that lives only on the phone").
Claude Code and Codex run in both, and both come back by themselves ("It keeps going").
Before the person taps one of the two the app fetches nothing and starts nothing. The Play version
contains none of it.

## How it works on Android

```
Autark app (its own process, foreground service PhonePcService)
 └─ libproot.so            from the APK: the only native program Android lets the app start
     └─ libproot-loader.so from the APK: maps every other program into memory
         └─ /              no_backup/phonepc/root: Alpine Linux 3.25.1 (musl), in the app's private folder
             ├─ node 26, git, bash, curl, ripgrep …   (Alpine packages, signed by Alpine)
             ├─ /opt/autark-runtime                   the headless runtime from the APK (app/runtime-cli.mjs --data …)
             ├─ /root                                 no_backup/phonepc/home: people's work, beside the Linux, not in it
             └─ claude, codex …                       fetched from npm by the phone, when the person wants them
```

- **Why a Linux of our own.** Android has no bash, no git, no Node, and a C library (bionic) that programs built for Linux do not run on.
- **Why proot.** An app for Android 10 or newer may not start programs from its own writable folder: the system's rule reads
  "Block calling execve() on files in an apps home directory. This is a W^X violation" ([SELinux policy, Android 16][sepolicy]).
  Programs that came with the APK may start, and memory may be mapped from the app's folder. proot uses exactly that: it catches each
  start and lets its loader map the program. It also makes the folder look like `/` and the app's user like root, so Alpine's own
  package manager works. The app tries a direct start once and logs how it ends: with "Permission denied" from Android 10 on, so the
  proof shows the rule is real, and with "No such file or directory" on Android 8 and 9, which do not have that rule yet.
- **Why Alpine.** The base is 4 MB, its Node is current (the runtime needs 22.16 or newer), and Claude Code has an official musl build.
- **What is pinned.** proot 5.1.107.105 and talloc 2.6.0 are built from hashed sources with the Android NDK (`apps/android/native/proot`),
  proot with one change of ours (`old-android.patch`, see "Old kernels" below), Alpine's base by hash (`LinuxImage.java`); its packages
  are checked by Alpine's own signatures. No binary lies in the repository.
- **Where people's work lies.** `/root` inside – the home of the one user there – is a folder of its own beside `root`. The Linux can be
  built again or taken away (`LinuxHome.removeLinux`) and the work stays; only `removeWork` takes that.
- **Licences.** proot's files say GPL-2.0 or any later version, talloc's LGPL-3.0 or any later version. Linked into one program they are
  passed on under GPL-3.0. It is a program of its own that Autark starts, so Autark itself stays Apache-2.0 (GPL-3.0, section 5,
  "aggregate"). `native/proot/build.sh` makes what the licences ask for together with the programs: the texts and an exact notice for
  the APK (`assets/phonepc/licenses`), and the complete source as one archive, `autark-android-proot-source.tar.gz` – the upstream
  archives, our four small files and the script. **Whoever offers the APK offers that archive beside it** (section 6 d). The proof
  builds the programs again from the archive alone and compares every byte.
- **Alpine's packages are not our distribution.** The APK holds an address and a hash, no file of Alpine. The person's phone fetches the
  base and the packages from Alpine's servers or their mirrors, when the person switches this on; no copy passes through us or lies with
  us. To convey is "any kind of propagation that enables other parties to make or receive copies" (GPL-3.0, section 0), and the one who does
  that here is Alpine, who also offers the sources; to receive and run a copy the person needs no licence (section 9). This ends the
  moment a Linux comes inside the APK or from a server of ours, as the Play version would need (stage 7): then busybox, git, bash and
  every other package need their notices and their source from us. This is our reading of the texts, not a lawyer's.

## The switch: this phone as one of your PCs

**One place for agents on this phone.** On the phone, Settings › Devices begins with "Agents on this phone". Its first row, "Agents may
work on this phone", decides for the whole phone, its screen and apps with it; beneath it stand the shared files, "Code from agents" and "Use this
phone as a PC", the switch this page is about. Off on top ends all of them on the phone itself, also when the PC is off, unreachable or older and
still believes it is allowed: `AgentsRule` says what holds, `AgentsHere` keeps the person's word, and `UseLink` asks it before every
step. What was on beneath comes back when the top one goes on again. Every PC the phone is paired with hears of it (`phoneUse.agents`)
and shows it in its own list as the phone's switch, without a second one. It is one switch for the whole phone: in two companies, the
"Agents off" one of them had set on its PC becomes the phone's off for both.

Until the person taps it, everything stands as before the update: with phone use, shared files or the phone's own agents set up, it
shows on. With none of them it shows off and says that an agent has to ask here first: no agent can do anything, and one that tries
makes the phone show its person the request "Let the AI use this phone" (`AgentsRule.asks`). "Don't ask" beside the switch, or tapping it
off, is the firm no: from then on an agent's step shows nothing and is refused.

Only the website's app has this place; the Play version has none of these rows. What the switch cannot do: refuse a PC that holds the phone over a debugging cable. There the
PC's phone tools refuse, once it has heard of the switch.

**What the person sees.** "Use this phone as a PC" is off. Turning it on says how much the phone fetches and keeps
and asks; then the row shows each step, and in the end "On as … (Linux)". The phone's PC is a device of its own beside the phone, with
shell, files and git, without a screen and without a browser. While it is on Android shows a notice, "Agents on this phone", with Stop. Off stops the runtime and
keeps everything; on again needs no download and no code. "Remove" in the row's menu says goodbye to the company, then takes the Linux,
the company's keys and the agents' files off the phone. "Licences" in the same menu opens the notices that lie in the APK.

**Who does what.**

```
Settings page ──remote.invite──▶ the person's PC (the one the phone is connected to)
     │  one-time code, 30 minutes, only for this company
     ▼  the app's own message port (NativePort 'phonePc')
PhonePc ──▶ PhonePcService ──▶ PcRun ──stdin──▶ runtime-cli --attended --peer self   (joins, then answers over the peer link like any PC)
                                 ◀── {"peer": port on 127.0.0.1, "fp": its device key's fingerprint}   (relay/OnThisPhone.beside)
```

- `PhonePc` routes each company to its `HostedPc`, which holds its switch. `PhonePcService` manages their notices, wake locks and network,
  `PcRun` the process: it starts the runtime, sees it end, and starts it again after 2 s, 10 s, 30 s, 2 min and 10 min. One that
  still ends within ten minutes of its start then stays off, and a notice says so; without a connection it goes on waiting. What only
  the person can solve (no room, wrong processor, a refused code) stops at once with the reason and what helps. What it does with a start
  that hangs and with a process that Android ended stands under "It keeps going".
- The other end of the lines is `apps/desktop/src/runtime/remote/attended.ts`. The end of stdin means stop, so the runtime never
  outlives the app.
- The processor is kept awake while the Linux is set up and while an agent works, not otherwise. For work with a time, Android's alarm
  wakes the phone (`DueAlarm`, "It keeps going").
- After a restart of the phone, an update of the app, or when Android ended the app, it is back by itself ("It keeps going").

**Why no second person and no typed code.** The code is what "Add a PC" makes: 30 minutes, once, answered only by the PC that made it,
role `own` – the new device belongs to the person who asked. The page asks for it as the person, and in
Secure mode nobody else may (`remote.invite`: no agent). The switch opens nothing a paired phone could not do before.

- **How the code travels.** Page, app memory, the child's stdin. Never an argument, an environment variable, an intent, a file or a log:
  an agent's shell beside the runtime can read the arguments and the environment of every process there. If the app ends before the code
  was used it is gone, and the person taps once more.
- **An employee's phone** joins as that member's device and gets what a member's PC gets: the member's own things, no stored secrets of
  the company. The CEO's phone PC is a PC of the CEO and gets what those get, stored model keys among them.
- **No port to the outside.** The runtime runs with `--peer self`: it calls out to the company's PCs, and its one listener is on 127.0.0.1
  only. Nobody can find it or join the company through it, and it is told to no other device (`findable: false` in `cli.ts`). Another app on the phone
  can reach the port and gets nothing: both ends prove their pinned device key first, the runtime talks only to devices of the company,
  and the app only to the runtime whose fingerprint came over its own stdout.
- **The phone's networks.** Android hides them from the Linux, so the app tells them: `{"nets":[{"name","kind","addresses","gateway"}]}`
  right after the key, with `{"reconnect":true}` when the network, its name servers or an IPv4 address changed, alone when only an IPv6
  address did or when the last network ended, and as the answer to the runtime's `{"nets":true}` – Android reports no hotspot, so what
  needs the list right now asks for it. An address that left ends the connections that hung on it at once (with an empty list
  nobody can tell, and the keepalive ends them); one that came changes nothing (`NetList`, `devices/phone-nets.ts`, `devices/net-change.ts`). `os.networkInterfaces()` stays empty there. No address is logged.
  A Wi-Fi that ended may leave its address on the interface for a while, and by the interface's name that would be a hotspot. So the app
  leaves an address out that one of Android's networks had, until Android names a network there again or the address was gone once
  (`EndedNets`); a hotspot on the same interface has another address and is listed.
- **A port for seconds.** A phone of the company that is linked over the meeting server may ask for a direct way (`direct.open`, with the
  networks it is in). The runtime then opens one random port on its own Wi-Fi, cable or hotspot IPv4 address in one of those networks, for
  20 seconds at most and for that phone's key alone, and closes it once the two are linked; the link stays. It serves the upgrade on
  `/peer/phone` and answers 404 to everything else. Never on mobile data, in a VPN or on 0.0.0.0; three times without a link, then not
  until the phone's networks change. The rules and why: `http/door.ts`.
- **Where the keys lie.** What the runtime stores encrypted (API keys, sign-ins, the company's private key) opens with one key of 32
  bytes. It lies closed with Android's Keystore in `no_backup/phonepc-key/box`, beside the Linux and outside Android's backup
  (`KeyBox`, `KeyLock`). At each start the app opens it and hands it to the runtime as the first line of its stdin (`--key-in`), so no
  file, argument, environment variable or log holds it open. A phone from before this has it as a file, `home/.autark/runtime.key`:
  the app closes it into the box, checks that it opens again, and only then the runtime deletes the file. A box that does not open any
  more is said as it is and nothing is deleted. What this does not do: proot is no wall. An agent's shell there runs as the same Android
  user as the runtime, which holds the key in its memory. The app's own company keys still lie in a file of its private folder.
- **Phone lost:** remove the phone and its PC on another device of the CEO; both are refused from then on, for good. **App
  uninstalled:** Android deletes the folder with the keys and the agents' files; the entry stays in the list until someone removes it.
  **The phone leaves the company, or is removed from it:** its PC goes with it.

**When your PC is off.** Agents that work on the phone – the person moved them there under "Works on" – go on, as long as their model can
be reached from the phone: with an API key, yes; with a Claude or ChatGPT plan, once its program is on the phone (below). Agents of the PC wait, and the
chat says so: "… works on Office PC, and that PC can't be reached right now. Your message waits and goes to … as soon as the PC is back."
The person can move them to the phone meanwhile. Nothing moves by itself.

**The phone's screen.** The Linux has none, but the phone does. Where the person allowed phone use in the app, an agent uses the
phone's screen with the PC off as well: the app's link for that company then goes to the runtime inside the phone. It is the screen the person sees,
so not for several agents side by side, until the person switches on Full access ("A screen of their own" below).

**Moonwalk runs in the phone.** A Moonwalk job from the bubble runs in the runtime inside the phone when that is on and has a plan or key
that can do the work: the engine there, the model's calls straight from the phone to its provider, the presses through the app's hands
over 127.0.0.1. No PC and no server in between, and no sign-in is moved for it (28.12.2026).

- **Who chooses.** The app, by itself (`phoneuse/MoonWay`, `UseLink.routed`): the phone first; when it says no before the job began (no
  account that can work, phone use not ready) the PC the app is linked to, as before. When the answer to a start was lost it is not
  started again, because it may have begun. When neither can, the bubble says in one sentence what to turn on.
- **A running job stays where it began**, also when the page moves to another PC: the words the person adds in the live session (`MoonSession`),
  their answers to its question (`ask`) and stop take the way of its id. The session hears the jobs of both runtimes together, so it
  never takes a job for over because the other runtime does not know it. What it does in the PC's browser stays the PC's.
- **The way.** While the page rides a channel to a PC, `PhoneConnection.openBeside` holds a second, direct one to the runtime inside the phone.
  The page never gets its frames. In a company that lives only on the phone the page's own channel is that way already.
- **One at a screen.** While one runtime's Moonwalk job works, steps that come from the other are refused; after a minute without a sign of
  life they are not.
- **Warm.** Under proot a program's start costs more than a question. So `moonwalk.warm` starts the plan's program when the session opens, and again after each job
  (`runtime/moonwalk/warm.ts`); the job takes it over, and nobody's is closed after two minutes. A key needs no program; with an OpenAI key the connection to Luna Decisions is opened then too.
- **Ahead.** With an OpenAI key an app opens while its name is still being said. The app tells the names under its icons once (`moonwalk.warm`, `apps`) and
  the words as they come (`words`); Luna sees only the names that stand in those words, and `app` in the answer is one it is sure of. The app opens it itself
  (`UseService.openAhead`), never behind the lock, and the job begins in it (`runtime/phone/moon-ahead.ts`). Nothing but opening goes ahead of the whole sentence.
- **Where a command ends.** On the live line it ends once they have been silent for as long as the line's last words lately took, and a spare (`MoonEar.Lags`; the PC's
  ear `main/moon-ear.ts` does the same): the second highest lateness of the last eight orders and 250 ms, at least 600 ms, at most 1250 ms, 750 ms at first. Words
  that surely go on ("open Paint and") wait at least 1000 ms. How late the last word came stands in the job's log (`moonwalk heard`, `late`, ms only). Without the line a
  pause of 600 ms ends the command. What nothing takes back (send, delete, a key) waits until they have been silent for 700 ms and the job has all their words
  (`runtime/moonwalk/still-speaking.ts`): for that the app tells the runtime of each new word (`moonwalk.warm`, `ends`).
- **Where the seconds go.** The runtime that does the job writes the times into its own `logs/runtime.log`, here under `~/.autark` in the
  phone's Linux: `moonwalk warm` once (`start` the program's start, `saved` the part of it that was over before the job) and
  `moonwalk step` for each step (`thinking`, `first`, `doing`, `rest`, in ms). Numbers only, nothing of the job or the screen.

**A screen of their own.** With Full access on in the app (Settings › Meetings, website version, Android 14 or newer) and the company in
Trust AI, an agent on the phone gets the second screen an agent on a PC gets: its apps open on a display the person does not see, also while the phone is locked.
How that screen and Full access work, and where they end, is in [PHONE_SECOND_SCREEN.md](PHONE_SECOND_SCREEN.md). The runtime inside the
phone goes the same way as one on a PC, over the app's link to it, with three differences (`runtime/phone/adb-here.ts`):

- **adb comes when it is needed.** It is Alpine's own package, about 20 MB to load and 53 MB kept, and no part of the Linux the app sets up:
  a changed image would make every phone build its Linux anew, also those that never switch Full access on. The first app an agent opens
  with Full access on fetches it. That step waits a minute at most; then the app opens on the person's screen as before, the
  answer says that adb is on its way, and a later `phone.open` gets the second screen. A Linux that was rebuilt fetches it again.
- **No port.** Every app on a phone reaches 127.0.0.1, and neither adb's server nor the helper behind the door asks who is there: on
  their usual ports any app could work with the rights of `shell`. Here both are files in `/tmp/.adb`, a folder only Autark's app may enter.
  An agent's own `adb forward` listens on a file there too; one that names a port is refused (`files/shell-phone.ts`).
- **One phone.** The server looks for no others, on USB, in the network or as emulators.

**The link repairs itself** (`runtime/phone/adb-repair.ts`, on a PC as on a phone). On 23.12.2026 adb's server hung: its port still took
connections, no command got an answer, and only ending the process helped. So a step still running after three seconds now asks the
server itself for its version (`host:version`), which needs no phone:

- **It answers:** it is well and stays, however slow the phone or the file is, because Android Studio and others share it. When the step's
  whole time is over and the phone does not react to an empty command either, that one phone's connection is renewed.
- **It is silent twice in a row, three seconds each time:** it hangs. If the program that holds the port is adb, that process is ended and a fresh
  server started; any other program is left alone, and the message names it. The phones it had are connected again, those that come through
  the Autark app over a new port. `adb forward` rules other programs had set there are gone, as they were with the hung server.
- **The step** runs again if it only reads. A tap or typed text may have arrived, so the agent is told to look at the phone first.
- **Once per hang:** steps that fail together share one repair, and within a minute there is no second. If it did not help, the message and
  `phone.status` say why. `phone.status` also says for every phone whether its adb link is up or being repaired.

adb's server and one `adb shell` for each second screen are programs of the app like any other: they count among Android's 32 ("It
keeps going"), and they end with the runtime. Without Full access, in Secure mode, or on Android 13 and older, it stays the person's screen.

**What the phone can open.** `phone.shortcuts` finds what one step opens on this very phone – its apps, its settings pages (also those
about one app), its apps' own long-press shortcuts, the home screen, notifications and quick settings – and `phone.open` takes the id it
gives as `shortcut`. It is the same on a phone a PC reaches (`runtime/phone/shortcuts.ts`):

- **Two readers, one list.** The Autark app answers what it can start itself, with the names people see (step `shortcuts`,
  `shared/api/methods-phone.ts`); over ADB the runtime reads the same with Android's own commands (`adb-shortcuts.ts`). What only ADB lists
  opens only over ADB. The settings pages asked for are those in `settings-pages.ts`; a phone lists the ones it has. The list is
  kept for two minutes and read again when something is missing in it.
- **Only what is listed opens.** An id is looked up in the phone's list; an intent, a component or an extra from the model never reaches
  Android. Over ADB too an entry is only what any app could start: exported, and without a permission of its own. That holds for the place
  a shortcut leads to as well, because Android refuses ADB the rest. A shortcut is checked again as it starts, and one into another app is
  listed only when it hands that app nothing: no address, type or extras. The few pages that ask for a permission and only show something
  carry `shell` in the catalogue; they open only over ADB. Two of them pair a device and switch Bluetooth on, so they say `acts`.
- **It says what came of it.** Some settings pages come up and close again (developer options that are off), so one has to stay for a
  second. The answer else names the app that is in front instead, or says that the screen is not known – also when that app was in front
  before, so the page from before may be the one that shows. A start Android refused comes with Android's reason.
- **Nobody is called.** A shortcut that calls somebody at once is left out, by its action and its words, as a `tel:` link only fills the
  dialer. One that does something else at once, such as a recording, says `acts`.
- **The person's yes is the app's.** An entry asks for the app it opens, as `phone.open` with a package does; a settings page asks for the
  settings, and a shortcut that leads into another app (only the Autark app opens such a one) for that other app.
- **On the second screen** `am start --display` starts it, and the helper then says what shows there. The home screen is the version the
  phone's own launcher has for second screens (SECONDARY_HOME), from Android 15 on: Android 14 brings it up in front of the person, so there
  it is refused. Anything else that cannot be there opens in front of the person, and `why` says why.
- **On an iPhone** the list is the app's own (`apps/ios` `Core/QuickOpen.swift`, checked in `iphone-entries.ts`), because iOS gives an app no
  list of what is installed: known apps by the links their owners publish, and the settings pages for which Apple has a public call.
  `App-Prefs:` links are private and cost apps their review, so no other page is offered. A universal link opens the app or nothing, never
  the browser. iOS opens something for an app only while that app is in front; Autark is behind afterwards, which the answer says as `away`.

## A company that lives only on the phone

**What the person sees.** In the website APK, on first start or with **+**, choose a user, then **New company**.
Each new company asks before setting up its own Linux (45 MB to fetch, 125 MB kept); one line shows each step, and Cancel takes everything away again. Then the
ordinary page of a new company opens at its first card, "AI": an API key, or Claude Code or Codex after "Get". From there it is the
company everybody knows, with its Manager, chats, tasks and settings.

**Who does what.** The app shows its page itself, as it always did, and only needs a PC to talk to. Here that PC is the runtime inside it.

```
New company        ──▶ OwnStart ──▶ PcRun ──stdin──▶ runtime-cli --attended --own --key-in --peer self
                          │   the key first, then {"name", "company"} only with --founder-in, then {"phone": …}
                          ◀── {"grant": …}: this phone is the owner's device     {"peer": port on 127.0.0.1}
                          ▼
                  the pairing a typed Company ID would have made; relay/OnThisPhone says where its PC is
```

- **Nobody else can get in this way.** The listener that stays is on 127.0.0.1 only and names no address to anyone, and it talks only to
  devices of the company, as on every PC. The runtime adds a phone without a second Accept only over its own stdin, which only the app holds.
- **Without the internet.** A PC that runs on this phone counts as online while it runs, whatever the meeting server says or when it cannot
  be reached. The page opens; what then still needs a network is the model.
- **Off and on.** "Stop" in a company’s Android notice ends that runtime, also over a restart of the phone. Opening that company starts it again.
  There is no switch in Settings for it, because those Settings come from the runtime that would be off. It does not hang on "Agents may work on this phone" either.
- **Several companies.** Host zero keeps the original installation (preferences, Linux, key box, Keystore alias and Files root).
  Later hosts use monotonically increasing suffixes. A deletion never gives an older Files grant access to new work. Only the APK assets
  and native libraries are shared; each host has its own Linux, home, alarm, port, running process and Stop action. These directories
  separate data but are not an OS sandbox: programs run under the same Android app user.
  A confirmed but interrupted setup belongs to the selected local user and can be continued by that user alone.
- **It exists once.** A lost phone, an uninstalled app or cleared app data is a lost company, until a PC is added as a further device and
  has its copy. There is no backup in this stage. So every Forget, Delete or Remove asks one question that names the company and says
  whether there is another copy. If the phone falls out of the app's list in any other way, the company stays, and the start screen
  offers "Open company on this phone".
- **After a restart** of the phone, an update of the app, or when Android ended the app, it is back by itself, see the next section.

## It keeps going

For both ways, the switch and the company of its own. What the emulator showed and what
nobody measured stands at the end of this section. `LinkReturn`, the app's receiver for a restart and an update, brings the link back and
then calls `PhonePc.back`.

**Back without opening the app.** `PhonePc.back` is what `LinkReturn` calls, after a restart of the phone (once it was unlocked the
first time) and after an update of the app. When Android ended the app's process, Android itself starts the service again
(`START_STICKY`), with an empty intent. Both ask the same rule, `BackRule`. It stays off:

- after "Stop" in the notice and after the switch went off, over any number of restarts;
- in a company of the person's PCs while "Agents may work on this phone" is off, or when this phone never finished joining;
- while it is being removed from the phone;
- when a company of its own was begun and nobody was ever in it: the start screen offers that one.

**No loop.** A start that takes the app down each time would do so at every boot. So it starts by itself at most four times within an
hour; then a notice says it stopped, and opening Autark starts it and the count anew. The same kind of notice appears when Android does not
let the service start.

**A start that hangs.** On a few custom kernels proot never answers. `PcRun` counts from the last sign of life, a new step or more bytes,
and not from the beginning: 5 minutes without one, 15 while something is being fetched, unpacked or installed, and 12 while it joins a company,
because the join itself looks for a device for up to 3 minutes and then waits up to 7 for its answer without a word (`headless-join.ts`). The
slowest start measured was 53 s, so a slow phone has room, and a slow download that still moves is never cut off. The first time it ends the
process and tries once more; the second time in a row it stays off and the person reads: "It started and then did nothing more. Restart the phone and try again. A phone
with a changed Android may not be able to run it." A runtime that is on may be silent for as long as it likes.

**Ended by Android's process limit.** Over 32 child processes of all apps together, Android ends the oldest first, and that is proot itself.
`PcRun` sees exit 137 without a stop of its own, starts it again as after any end, and if that keeps happening the person reads what helps:
closing other apps, because short memory ends it with the same 137, and "Disable child process restrictions" in Developer options (Android
14 and newer; before that only adb changes it). Programs that outlived
their proot are ended before a new one starts (`Leftovers`), so they neither count against the limit nor hold files.

**Staying below that limit.** `system/phone-programs.ts` keeps Autark to 24 of the 32; the rest is for other apps. At most three turns with a
program of their own (Claude Code, Codex, another CLI) run side by side, and a part that another turn waits for may be a fourth. The others
wait in the same queue as for memory (`agents/dispatch-memory.ts`), the chat says "Waiting for its turn on this phone", and they start by
themselves. Agents on an API key need no program and never wait for this. Idle Codex and other CLI programs end after two minutes instead of ten.
The three come from this count: proot and the runtime are 2, and a turn gets 6. Claude Code and Codex side by side with small commands were 4 to 7
processes with the runtime, so about three each; the other three are an estimate, room for a command that starts more, such as npm.

**What the agent reads.** A program that ends by signal 9 without Autark having done it is told as probably ended by Android: look at what the
command already did, run fewer at once, try again. A turn that lost its CLI this way is tried again once, if no step with an unknown effect ran.
Stop, a time limit and the end of the runtime end everything below a program, also what went into a process group of its own. When Android ended
three within an hour, the person reads about "Disable child process restrictions", at most once a day. Two limits: Claude Code's own Bash tool still
shows a bare 137, and Autark cannot see how many programs other apps have.

**That switch.** Settings → System → Developer options → "Disable child process restrictions"; a tap on "Build number" seven times brings Developer
options, and turning those off resets it. Android 12L and 13 have no switch, there it takes a PC with adb:
`adb shell settings put global settings_enable_monitor_phantom_procs false`.

**The battery question.** Android's own dialog, once per installation, shared with phone use: right after the person turned agents on here or
started without a PC, with the work already going on behind it. "Deny" changes nothing else and is not asked about again. Until Settings
has a row for it, the later way is Android's: Settings → Apps → Autark → Battery → Unrestricted. With the exemption the app
[keeps its network and its wake lock in Doze][doze]; it is also one of the reasons for which Android lets a service start from the background.

**Work with a time, while the phone sleeps.** While no agent works the processor may sleep, and the runtime's timer stands still with it.
On a Galaxy S23 with the screen off a timer of five minutes missed three beats that way (23 December 2026). So the runtime tells
the app when its next work is due (`{"due":…}`, the time that also stands in `next-due.json`), and the app sets one alarm of Android's for it,
`DueAlarm`. The alarm goes off, the phone stays awake for a minute, three when the runtime has to start first (more while it pauses after failed starts), and the app says
`{"due":true}`: the runtime does what is due, and from then on the working agent keeps the phone awake. Each time the app writes into Android's
log (`PhonePc`) how late the alarm went off and for how long the processor had stood still, so a real phone shows it too. If the runtime is gone, it
comes back by the same rule as after a restart; when that rule or Android refuses, the phone may sleep again at once. The alarm goes away with
the switch, with "Stop" in the notice, with the company and when the runtime stopped for good: due work does not bring that one back. After a restart
of the phone Android has forgotten the alarm; the runtime comes back by itself then and names the time again.

**What Android allows**, read at the source on 23 December 2026:

| | |
| --- | --- |
| After a restart or an update | A receiver of `BOOT_COMPLETED` or `MY_PACKAGE_REPLACED` [may start a foreground service][bg-start] from the background. |
| Which types | From `BOOT_COMPLETED` not dataSync, camera, mediaPlayback, phoneCall, mediaProjection and microphone ([Android 14 and 15][fgs-changes]). Ours, specialUse, is not among them, and the pages on [Android 16][a16] and [17][a17] add none. |
| The process ended | [`START_STICKY`][sticky]: Android starts the service again later with a null intent. In [Android's source][active-services] (12 and 16 read, `setFgsRestrictionLocked`) it is the same service record, and a permission it got at its first start is not asked for again, so the ban on background starts does not reach it. That does not hold for a process ended before its first `startForeground`. After repeated crashes Android gives up by itself. |
| Force stop | [Nothing comes back][a15] until the person opens the app. "Stop" in Android's list of active apps ends the app too. Neither can or should be got round. |
| An alarm in Doze | [`setExactAndAllowWhileIdle`][alarms] goes off there too. Android 13 and newer give the right to it at the installation (`USE_EXACT_ALARM`); on Android 12 the person can take it away (`SCHEDULE_EXACT_ALARM`), and then the alarm may come later. [Android's source][alarm-source] (16) allows 72 of them an hour in Doze. From an exact alarm the app [may start a foreground service][bg-start]. Without the exact right Android gives 7 an hour and no such start: a runtime that is there hears the alarm, one that is gone stays away, and the notice says that Android did not let it start. |
| Before the first unlock | The app [does not run][direct-boot], and its files and its key cannot be read; `BOOT_COMPLETED` arrives after the unlock. A phone that restarts at night for an update therefore waits for its person. |

The runtime's key stays readable without the app on screen: `KeyBox` asks Android's Keystore for no fingerprint and no unlocked screen, so
after the first unlock a locked phone starts it as well. Opening the box never makes a new key.

**Samsung and Xiaomi** have rules of their own on top. Known from their pages and from others, not measured by us:

- Samsung puts an app to sleep after about 3 days without use and [into deep sleep after about 16][samsung]; there it does nothing until it
  is opened. The person's way out: Settings → Device care → Battery → Background usage limits → Never sleeping apps. Samsung promises
  that foreground services of apps for Android 14 work as intended from One UI 6.0 on; [reports about older ones][dkma-samsung] say otherwise.
- Xiaomi has [a permission of its own for starting in the background][dkma-xiaomi], off by default and without an official way to ask for it:
  Settings → Apps → Autark → App permissions → Background autostart. Without it the phone may restart without Autark. Under App Battery
  Saver, "No restriction" helps against being ended.

**What the emulator showed** for the switch (`join.mjs`, Android 11 and 16, before this was merged with 0.3.76-beta.7), each time without
opening Autark: after the app's process was killed a new runtime ran within 3 and 10 s; after a restart of the phone it ran 2 and 8 s after
Android told the app and was online after 5 and 15 s; an agent then did a whole turn. After "Stop" and a restart nothing of it ran, and
opening Autark did not start it either.

**What it showed for a company that lives only on the phone** (`own.mjs --minutes 15`, Android 16, two emulators, 23 December 2026): after the
app's process was killed the company was open again after 4 and 8 s with nobody opening the app, and the Manager did a whole turn. Then a
to-do due in 15 minutes, the phone dark, off its charger and in deep sleep to the end, no agent working: Android's alarm moved with the to-do's
time and went off 0.0 s after it on both, the agent's turn began within a second of the time, and after "Delete this company…" no alarm was left.
The emulator's processor never stood still in that sleep. So this shows that the alarm is set, goes off in Doze and reaches the runtime, and
not that it wakes a processor that stands still.

**What nobody measured:** the alarm on a real phone, whose processor does stand still; a restart of the phone with a company that lives only on
it; both of these makers' phones and what they changed in Android's service code, a kernel on which proot really hangs, the [memory limits for apps][a17] that
Android 17 brings, and a night on battery. The update of the app is
tried only when `switch.mjs` is run by hand with `--before`, which the workflow does not do.

## The plans' programs on the phone

Six plans run on the phone with their maker's own program; API keys need none. The sizes are of 28 December 2026 (`PHONE_CLI_DOWNLOADS`):

| Plan | Program | Download | Why it runs in Alpine |
| --- | --- | --- | --- |
| Claude | Claude Code | 160 MB | a build for musl |
| ChatGPT | Codex | 155 MB | linked statically |
| GitHub Copilot | Copilot CLI | 180 MB | a build for musl |
| Grok | Grok Build | 56 MB | linked statically; packed once more with brotli |
| Kimi | Kimi Code | 17 MB | a script, started by this runtime's Node.js |
| Google, Code Assist Standard or Enterprise | Gemini CLI | 25 MB | a script, started by this runtime's Node.js |

A personal Google plan does not run there: Google moved those from Gemini CLI to Antigravity (June 2026), whose program needs glibc and
refuses musl. A Gemini API key works. Ollama and other models on the machine itself do not run there either.

The phone's Linux starts without all six: they are a lot of somebody's data plan, so none is ever fetched by itself. The person
taps "Get", or in Trust mode an agent does it for them.

**What the person sees.** While "Use this phone as a PC" is on, a row for each program stands beneath it. "Get" names the
download and what stays on the phone and asks; then the row counts the megabytes, also while the app is in the background, until it says "On this
phone". Once the maker has a newer release, "Update" stands there with the size of its download, and asks before it fetches (28.12.2026). A PC
of the company need not be there for it, and the rows mean this phone also while the page is connected to a PC. On the page of
the phone's own runtime (no other PC there) Settings › Models offers these six and API keys; adding a plan there asks for its program first,
with the size, and signs in once it is there.

Models names the place of every plan and key (28.12.2026, `ui/settings/plan-place.ts`): "My plans on this phone" are the phone's own, "My plans on
Studio" are a PC's. When that PC does not answer, its list stays with the time it is from, says that nothing was signed out, and its switches rest.
"Sign out" leaves a row that says whose plan it is and where, until the person signs in again or removes it.

**Signing in.** Mostly there is nothing to do: a plan's login already goes to every PC of the person (`devices/sync/kinds/logins.ts`), and the phone's
PC is one. Where no PC has one, "Sign in" on the phone's own runtime opens the maker's page in the phone's browser; the page comes back to the
program's own listener on the same phone, so confirming is all, and no code is typed. Grok, Kimi and Copilot show a page with a code instead.

**Who does what.** The app's page says `{t:'phonePc', get:'claude'}` to the app, the app says `{"get":"claude"}` to its runtime
(`remote/phone-programs.ts`), and `accounts/phone-install.ts` fetches the maker's own package from the npm registry: the newest release, the build
for this processor, checked against the sha512 the registry names, started once before it
counts. A lost connection goes on where it stopped. It lies in `home`, so a new Linux leaves it alone. Nothing updates it by itself:
the makers' own updaters are off there (`PHONE_CLI_ENV`) and Autark's starts none (`engines/cli-update.ts`, `phone`), because each would be such a
download without a question. At its start and once a day the runtime asks the registry for the newest version number, a few KB, and offers it in the
program's row. A tap fetches it beside the old copy, which takes no new session from then on and goes once nothing runs from it; an update that
fails leaves the old copy in use.

**What holds them.** Codex' own sandbox cannot run in an app (below), so on the phone it is off. In Secure mode both
programs ask the person before they change a file outside the open folders and before a command (Codex skips the ones it knows as
harmless), and after a no the step does not happen. Where the person opened "commands", the commands of both run without asking, and with no
sandbox the folder and web limits do not hold for them (on a PC that is so for Claude Code only). In Trust mode neither asks. Claude Code refuses its
"allow everything" mode for root, and the user in the phone's Linux looks like root, so there Autark answers each of its questions with yes.
Android's wall around the app stays in every case; inside it an agent reaches everything Autark keeps on the phone.

## Your code on the phone

**git.** An agent on the phone clones a private repository at github.com, commits, pulls and pushes with the GitHub sign-in the person
gave Autark once under Settings › Apps › GitHub. It has the rights for that already. Without one, git's answer is a
sentence that says where to sign in. An employee's phone does not get the company's stored sign-ins, so there it says the same.
Commits carry the name git is told, as on a PC; where nobody told it one, "Autark".

**How the token travels.** It is the same on a phone and on a PC. `engines/git-signin.ts` names `wf git-credential` to git as the helper for
`https://github.com`, through git's own variables, in every agent's shell. git runs it, it asks the runtime (`github.credential`), and the runtime
answers only an agent of its own company, by the proof that agent's shell carries until the runtime restarts. In Trust mode the agent just
works; in Secure mode the person is asked under the switch for sign-ins. The token goes through git's pipe as a ready header marked as not to
be kept: Autark puts it in no file, log, argument or environment, and git's own `store` and `cache` leave it alone. Any other helper that git
has for github.com is handed it with that mark. Another host, `http` or a redirect gets nothing. git 2.46 or newer can take it so; the phone
has one, and an older git on a PC works as it did before. **What this does not hide:** an agent may run the helper itself. Its commands go
through Autark's own shell, with Claude Code and Codex too, and that masks the token on its way to the model like every stored secret. But any
command an agent writes can use it. The switch is the control.

**The Files app.** While the phone's Linux is set up, Android's own Files app has "Autark" among its places: the agents' work folder
(`Workforce`), to open, copy in and out, make a folder, rename and delete. `WorkFolders.java` holds the one rule. The runtime's data, sign-ins and keys lie
beside that folder and have no name there. A name that begins with a dot and a link are not shown and not followed. So a repository
copied out comes without its `.git`: to take a whole one along, let the agent push or pack it. Moving to another app copies and deletes file
by file, each folder after what was in it ([MoveJob]), and what is not shown would be gone unseen. So two kinds of folder are not deleted there:
one with a repository in it, and one that shows no file at any depth and is not empty (a `.env`). Moving such a folder takes along files that are shown and stops
there; the hidden ones stay on the phone, and in a repository `git restore .` brings the committed files back. An agent deletes what stayed.
A clone an agent puts elsewhere in its home folder is not shown.

## An agent's own code in the app

"Code from agents" (Settings › Devices, off at first, in the website's app alone) needs no Linux. An agent sends a short JavaScript with
`phone.script`; it runs inside the Autark app with Android's own classes and the app's permissions, and its answer goes back. The person
allows it once per company with the fingerprint or the phone's lock, and Android asks for each permission itself. The code is in
`app/src/site/java/…/code/`: `AgentCode` takes the request, `CodeService` runs it in a process of its own (`:code`), one piece at a time, and
that process ends with it.

**Two walls, because the process has the app's own user number.** To Android it is Autark, so Android keeps nothing of Autark from it.
- **Files: `native/code/gate.c`, set by `CodeGate` before any code runs.** The kernel hands every call that opens, makes, moves or removes a
  file to the gate, which judges the file really reached, not how its path is written. The same holds for a socket's name, for a watch on
  a folder and for what the process already had open. Inside the app's data the code has its own folder
  (`context.getFilesDir()`) and its own settings, nothing else. No list of Java classes is needed for that, and it cannot be taken back while
  the process lives. Where it does not stand, no code runs. It is 64-bit only, so a phone with a 32-bit Android has no code field.
- **Android's services: `CodeGuard`.** What Android does in the app's name does not pass through the gate. So each call the code makes is
  looked at first: Autark's own screens, services and providers are refused, and so are the ways out of the engine (reflection, class loaders).
  An Intent is looked at again after each change, because Android's builders keep the very one they were given.
  Of the notifications the code reaches those whose tag, and the channels whose id, begin with `code.`; it could otherwise take an open question
  away or silence calls for good. The app's jobs, and the bare services behind Android's managers, are closed.
  The providers that hold private files refuse that process themselves as well.

Whether a file exists, its size and its times stay visible. The app's folder on the shared storage (`Android/data/<package>`) lies outside the
gate, so the code can read it: files saved on Android 8 and 9, and shared files while they are on their way. Nothing private belongs there.
The gate's own attacks run with `native/code/test.sh` on both processors.

**From the PC to the phone.** It is one tool for what would else need a new one per idea: a fresh position, a sensor, Bluetooth, order in the
photos. It works the same on a phone a PC reaches and on the phone an agent lives on.
- **The way.** `runtime/phone/script-tool.ts` (the tool) → `script.ts` (limits, waiting time, the answer's text) → `phoneUse.request` with op
  `code` and `{code, seconds}` (`shared/api/methods-phone.ts`) → the app. The PC waits the code's seconds and 80 more, because the person's
  time at a permission question does not count. A stopped run sends `done` with its job, and that ends the code on the phone.
- **Who allows it.** The app's own switch "Code from agents", off at first and for each company separately; an agent cannot turn it on.
  Beyond that a call counts as using the phone and as running code: in Secure mode the person is asked for both, each time, with the
  whole code to read, and a yes never holds for the next code.
- **Where it does not run.** On an iPhone (the runtime sends nothing there: Apple's App Store rules), in the edition from Google Play, on a
  32-bit Android and in an older app (the phone says so), and on a phone that only ADB reaches. It never falls back to a shell.

## What was measured

Runs 50980135664, 50981129569 and 50983275168, 22 Dec 2026; a range is the lowest and highest of the three. The emulators have 4 processors and 6 GB of
memory on a server with x86_64 processors, so times on a phone will differ; sizes hardly.

| Inside the app, no PC | Android 11 | Android 16 |
| --- | --- | --- |
| Linux installed, first command answered (one run) | 12 s | 33 s |
| Starting a program directly, without proot | refused, error 13 | refused, error 13 |
| Runtime up | 0.7–1.2 s | 0.9–2.5 s |
| One agent turn: script written, git commit, script run, result read | 1.0–2.1 s | 0.5–3.6 s |
| Three agents side by side, until the last one answered | 2.5–2.9 s | 1.6–3.0 s |
| Memory, runtime and its programs: one agent / three | 141–255 / 256–289 MB | 129–270 / 266–278 MB |
| Claude Code 2.1.354, one real turn with a shell command | 0.7–0.8 s, 140 MB | 0.3–0.7 s, 141 MB |
| Codex 0.179.0 | starts; own sandbox refused | starts; own sandbox refused |

Older Androids, run 51411603163, 23 Dec 2026, one run each on the same kind of emulator:

| Inside the app, no PC | Android 8.0 (kernel 3.18) | Android 9 (kernel 4.4) |
| --- | --- | --- |
| Starting a program directly, without proot | refused, error 2 | refused, error 2 |
| Runtime up | 1.4 s | 2.5 s |
| One agent turn | 11.6 s | 13.2 s |
| Three agents side by side, until the last one answered | 14.0 s | 14.0 s |
| Memory, runtime and its programs: one agent / three | 259 / 279 MB | 273 / 278 MB |
| Claude Code and Codex at the same time, one turn each | 3.8 and 3.8 s | 7.2 and 4.1 s |

In the first two rows of turns, 10 to 12 s pass after the agent's last step. `turn.mjs` starts the runtime as on a PC, and there it fills
the public library's catalogue at its first start, about 60 MB in one database file. proot stops at each read and write of it on these
kernels, so that is the likely cause; nobody has measured it. A phone's runtime does not fill it at the start (`runtime/main.ts`); the
first public search on such a phone would then have the wait. The last row was started the phone's way and has no such wait, but its
turns began 50 to 70 s after the start, so it does not test the cause.

| Size | |
| --- | --- |
| The website's APK, for everyone | 10.5 MB instead of 6.7 MB (the runtime 2.9 MB, proot for two processors 0.7 MB, licence texts) |
| Turning the switch on: Alpine with Node, git, bash, curl and ripgrep, then the runtime | 45 MB to fetch, 123 MB on the phone |
| Claude Code, on request | 153 MB to fetch, 302 MB on the phone (arm64: 157 and 326 MB) |
| Codex, on request | 154 MB to fetch, 413 MB on the phone |

The switch, from the join proof (run 51071610563, 22 Dec 2026; in other runs that day Android 16 took 24 to 44 s to join):

| | Android 11 | Android 16 |
| --- | --- | --- |
| From the tap to a PC of the company | 11 s | 53 s |
| PC off: an agent on the phone opens Android's settings on the phone's screen and reads them | 3 s | 5 s |
| Off, then on again: back under Devices | 1 s | 4 s |
| App in the background with a dark screen for 90 s, then a minute of deep sleep | stays online, agents answer | stays online, agents answer |
| App ended by force, then opened (before "It keeps going") | back after 4 s | back after 9 s |
| Network gone: the PC's list says offline | after 75 s; back 1 s after the network | after 75 s; back 1 s after the network |
| Phone restarted, Autark opened once (before "It keeps going") | back after 4 s | back after 22 s |
| Turns started in all of this, by 8 messages and 2 tasks of Autark's own | one each | one each |
| Removed | no file of it left | no file of it left |

A screen of their own, from its proof (one run, 51332270212, 23 Dec 2026, Android 16, no PC and no company before it):

| | |
| --- | --- |
| Full access switched on by touch, with the finger, Wireless debugging and the pairing | 36 s; Wireless debugging is off again afterwards |
| The first app an agent opens, adb fetched on the way | on its own screen after 13 s, 24 MB received; the person's screen still shows their home |
| Reading, two taps and typing there, while the person writes in another app | 19 s; the person's app got no touch and kept focus, keyboard and text |
| The same with the phone locked and dark | 14 s; the lock stayed shut and the screen dark |
| Another app at the folder of adb's sockets | "Permission denied"; the app listens on no port it did not have before |

What proot costs, in milliseconds (`speed.mjs`; the first two columns are one server in one run, without and with it; the app's are two
runs):

| | Alpine alone | through proot | in the app, Android 11 | in the app, Android 16 |
| --- | --- | --- | --- | --- |
| Calculating in Node | 4584 | 4602 | 4526–4929 | 8958–10918 |
| Starting Node | 39 | 53 | 90–113 | 122–141 |
| 200 short programs | 66 | 194 | 294–302 | 1300–1505 |
| Writing 1000 small files | 72 | 112 | 451–463 | 811–1710 |
| `git add`, 1000 files | 206 | 872 | 1676–1751 | 1508–3566 |
| `git commit` | 18 | 169 | 469–484 | 765–1088 |
| `git status` | 6 | 65 | 165–225 | 254–374 |
| ripgrep over them | 10 | 58 | 74–77 | 240–250 |

On Android 16 calculating, which proot does not touch, took twice as long too, so that emulator itself was slower; why was not looked
into. The arm64 Linux machine finishes the same turn through proot in 0.5 to 1.9 s.

## What Android limits, and what follows

- **Google Play.** "an app may not download executable code (such as dex, JAR, .so files) from a source other than Google Play"
  ([Device and Network Abuse][play]). The way above downloads Alpine and the CLIs, so it can ship in the APK from the website, **not in
  the Play version as built**. For Play the Linux would have to come inside the bundle, and what agents then install themselves stays
  a question only a review answers. The code (`src/site/…/phonepc`) and the files (`src/site/assets/phonepc`, the native programs) are in
  the website variant only; in the Play variant the class of the same name is empty (`src/play`).
- **Background.** A foreground service of type `dataSync` may run 6 hours in 24 ([timeouts][fgs-timeout]); the page names no such limit
  for `specialUse`, which asks for a described use and, on Play, a review ([types][fgs-types]). The service uses `specialUse`.
- **Number of processes.** Since Android 12 the system ends child processes of apps beyond 32 in total, and ones that use much processor
  time in the background ([how it works][phantom]). One agent turn needs the runtime plus its shell commands; several CLIs side by side,
  each with helpers, can reach it. API-key agents all live in the one runtime process, so they are the cheap way to work in parallel.
  How Autark stays below it stands under "It keeps going".
- **16 KB pages.** Google Play stops updates without support for them on 1 Feb 2027 ([page sizes][pages]). Our two programs are aligned
  for it, and the build fails if they are not.
- **Codex' sandbox** needs Linux features (namespaces of its own) that an app does not get: Codex starts in the app, but `codex sandbox`
  ends with "cannot establish app-server socket mount isolation". A plain container without proot refuses it as well. So on the
  phone Codex works with its own sandbox switched off; what holds it instead stands under "The plans' programs on the phone".
- **Speed.** proot stops each program at many system calls. Calculating is as fast as without it, short programs take about three times
  as long, git over many files four to eleven times (table above). With 1000 files that is two to four seconds; a very
  large repository will be felt.

## What was looked at and not taken

| Way | Why not |
| --- | --- |
| Programs renamed to `lib*.so` in the APK ([example][jnilibs]) | Allowed and fast, but every program and library has to be built for Android and shipped with an app update; Claude Code and Codex are not built for bionic. Right for proot itself, not for a whole Linux. |
| Termux as the base ([its exec workaround][termux-exec]) | Its packages carry the path of Termux's own app and would all have to be rebuilt for ours. Its trick of starting programs through the system linker covers bionic programs only. |
| Requiring the Termux app | That is how Hermes Agent, which the owner remembered, runs on Android ([its guide][hermes]). It works, but the person installs and operates a second app. |
| Android's own Linux Terminal (a real virtual machine) | Only for apps that come with the phone: "@SystemApi and require the restricted … permission, so they are not available to third party apps" ([AVF][avf]). It also exists on few phones: Pixels, some Samsung Exynos models, one Snapdragon phone so far ([overview][terminal]). |
| An older target version (28), where direct starts are still allowed | The app would lose what newer versions give it and could not be on Play; a step back for everyone. |
| nodejs-mobile (Node as a library) | The project's own newest release is Node 18, which ended in April 2025; the runtime needs 22.16. And still no shell or git. (A fork has Node 24, and for the iPhone, where nothing else is possible, a prototype stands on it: "iPhone, plainly".) |

## Apps that already do this

Looked at on 22 Dec 2026, from their own pages and code; nothing of theirs was installed or run here. Two of them stand on the same
ground as Autark (proot and Alpine inside the app, no Termux, no root), which is a good sign for the way chosen.

| App | What it is | What it showed on a real phone |
| --- | --- | --- |
| [Horus][horus] (MIT) | Claude Code, Codex and OpenCode in terminals; pinned versions with a way back; idle sessions are put to sleep | On a Galaxy S23 Ultra with Android 16, Claude Code, Codex, OpenCode and Gemini CLI installed, started offline and started again; 14 device tests passed ([its report][horus-arm64], Oct 2026). Signing in and real agent turns were **not** tested there. |
| [Buddy][buddy] (Apache-2.0) | Claude Code, Codex, OpenCode, Copilot, Hermes and others, several at once, each on a hidden screen of its own | By its own account tested most on a OnePlus 12 with Android 16; it calls itself early |
| [Agent Workspace][agentws] (Apache-2.0) | An agent of its own with cloud models, a model on a PC in the network or one on the phone; Linux is an extra | Nothing found |

**Ollama** is another kind of thing: it runs the *model*, not the agent. Its releases have files for macOS, Linux and Windows, none for
Android ([v0.40.25][ollama]); Termux builds its own. Claude Code, Codex and agents with an API key do not need it. Autark on a PC already
knows Ollama as a local server, so an agent on the phone could use the one on a PC in the same network (not tried).

What follows for the stages below:

- **Codex' sandbox (stage 3).** Both apps run Codex with its own sandbox off (`--sandbox danger-full-access`) because it does not work
  under proot; Horus' probe failed on the S23 Ultra as ours did in the emulator. Horus keeps Codex' approval questions on. Buddy does it
  only in its developer mode; otherwise Codex gets a read-only sandbox and no shell at all.
- **Signing in (stage 3).** In Buddy the browser opens, the person approves, and the app comes back by itself; for Claude it takes the
  one-time code from the confirmation page. That is the bar: no code to copy by hand.
- **Processes ended by Android (stage 4).** Buddy's guide names the sign, "exit 137" or "signal 9", and the remedy: Developer options →
  "Disable child process restrictions". Autark should recognise the sign and say so in plain words, and put idle sessions to sleep before
  it comes to that. Horus also found that ending proot does not reliably end its children, so each has to be ended by itself.
- **Several agents on screens of their own, without a PC.** The piece missing under "The phone's screen" above exists in Buddy: its Linux
  pairs with the phone's own Wireless debugging, on the phone itself, and starts a helper that gives each agent a hidden screen, also
  while the phone is locked. It needs Developer options and Wi-Fi once for the set-up, a tap to connect again after a restart, and on
  some phones (a Pixel 6a) the hidden screen sleeps when the phone's own does. In Autark the pairing is the app's part (Full access), and
  the screens are built, see "A screen of their own" above.
- **Battery (stage 4).** Horus asks for the exemption from battery saving; Buddy has the person set its battery use to "Unrestricted"
  during the set-up. Autark asks once, see "It keeps going".
- **Old kernels.** Before Linux 4.8 the kernel asks a program's filter for system calls first and tells proot about the call after that;
  proot does not expect this order and gave up. On such a kernel the app starts it without proot's own filter
  (`LinuxCommand.filterComesFirst`). proot then stops at every system call, also at each read and write, which a newer kernel lets pass.
  What that costs in real work is not known. In the one run `speed.mjs` gave 886 ms (Android 8.0) and 720 ms (Android 9) for writing 1000
  small files, and 1436 and 2190 ms for `git add`: neither is above what the Android 16 emulator gave. On x86_64 there was a second reason:
  Android's own filter for apps refuses the old calls `readlink` (before Android 10) and `mknod` (every version looked at, 8 to 16), and
  `old-android.patch` has proot make `readlinkat` and `mknodat` of them. ARM64 has neither call. With both, agents work on the emulators
  of Android 8.0 and 9, see "What was measured"; no phone with such a kernel was tried. Still open: Buddy names a few custom systems (kernel
  4.14.357 "openela") on which proot hangs. The start has a time limit and a sentence for that case, see "It keeps going".
- **Google Play (stage 7).** Buddy says Play turned it down because it carries out tasks through accessibility. Autark's phone use rests on
  accessibility too, so the Play version may fail on that and not only on the Linux.
- **A model on the phone itself, later.** [LiteRT-LM][litert] from Google runs small models inside Android and iPhone apps, tool calls
  included. Google gives 47–52 tokens a second for Gemma 4 E2B (2.6 GB) on a Galaxy S26 Ultra and 25–56 on an iPhone 17 Pro; Buddy
  reached about 24 on a OnePlus 12 and calls such models "not reliable for long tasks". So it is an extra for short questions without a
  network, and the one of these ways that also works on an iPhone – without a shell or git there.

## iPhone, plainly

- An app may not "download, install, or execute code which introduces or changes features or functionality of the app"
  ([App Review 2.5.2][apple]), and iOS gives an app no way to start another program. Claude Code, Codex, git and a shell are
  programs; what works there has to be built into the app.
- A Linux inside an app exists: iSH emulates a processor. Its makers say it is typically "5-100x slower than native code", and Apple
  refused them the faster way (JIT), also in the EU ([iSH, Oct 2024][ish]). Node and Claude Code are not usable at that speed, and
  Apple threatened to remove iSH once already, in 2020 ([report][ish2020]).
- In the background an iPhone app gets seconds, or since iOS 26 one job the person started, unless it plays sound, navigates or holds a
  call (2.5.4 forbids using those for other things). A company that works by itself while the phone is in a pocket cannot live there.

**What was tried** (`apps/ios/Inside`, a prototype for the simulator, in no app anyone gets): a small app that carries Autark's own runtime
and starts it on a thread of its own process, on Node 24 from a [fork of nodejs-mobile][nodemobile], without JIT. Agents with an API key work
there, several at once. The shell is one written in JavaScript that comes with the app ([just-bash][justbash]), with git beside it
([isomorphic-git][isogit]: clone, commit, push over HTTP or HTTPS; the proof pushes over HTTP to a server on the same machine); each line
gets a fresh shell in a thread beside the runtime, and a line that is stopped takes its thread with it. git and the shell reach only the
agents' work folder and a temporary one; a link in a cloned repository that points elsewhere is refused. The model was a stand-in that asks for real steps, as in the Android proof.

**What was measured** on 23 and 24 Dec 2026, with the stand-in model: an iPhone 17 Pro with iOS 26 as a simulator on GitHub's Macs, and the
same proof on Linux beside it. Run A (51441030204) began on a fresh simulator. Run B (51479768574) is the prototype as it is now; the app had
been opened there 160 times before, so its first start is not a cold one. A simulator uses the Mac's processor, so a real iPhone will differ.

| | iPhone simulator, run A | Run B | Linux |
| --- | --- | --- | --- |
| First start until the runtime answers, a later start | 9.3 s, 2.6 s | 5.5 s, 3.3 s | 0.7 s, 0.7 s |
| Memory with nothing to do, and at most with two agents at work | 228 MB, 341 MB | 225 MB, 317 MB | 127 MB, 330 MB |
| The first turn after the start: write a file, clone 301 files, commit, push, search, read (6 model calls) | 7.6 s | 3.7 s | 1.8 s |
| The two turns after it, two agents at once, the same work each | 3.6 s | 4.2 s | 1.9 s |
| The longest the runtime let a question wait meanwhile | 1.6 s | 0.2 s | 0.05 s |
| A command without end, stopped after 4 s | stopped, the next one runs | the same | the same |
| A page over HTTPS | works | works | not shown, no name server there |
| After the app was ended, and after it was installed again | chat and files are there | the same | the same |
| Left for another app | answers for 41 s, then iOS stops it; back in front it goes on in the same process | the same after 39 s | is not stopped |

**The app ended by itself in two ways, both over a file number.** Both are mended. The runtime, the shell and iOS's own code share one process
here, and with it one row of file numbers. Whoever closes a wrong one takes it from somebody else.

- *When a thread of the shell ended.* Node remembers which numbers a thread opened and closes what is left when the thread ends. The traces
  point at numbers that stay on that list after they were closed, so the thread closed one that had a new owner by then, and the app ended with
  an abort in `uv_async_send`. With the list the app ended in 8 of 9 launches, without it (`trackUnmanagedFds: false` in
  `host/inside-process.ts`) in none of 9 (run 51461134282). Why a number stays on the list is not known. The price: a line that is stopped while
  it reads a file may leave that file open.
- *At the start.* On the simulator the app sends its output into two files. It did so with `freopen`, which closes number 1 first and then takes
  the lowest free one; a thread of iOS's own start can take number 1 in between. In 1 of 60 launches it did: number 1 was closed and the output
  lay on number 4. With `open` and `dup2`, which never leave the number free, in none of 60 (run 51479768574). That is the likely reason why
  the runtime once ended at its start with `open ENOTTY` (run 51461134282); 40 whole starts afterwards, 20 with each way, all came up.

**The decision (23 Dec 2026): not built into Autark now.** It works, and it is not what was asked for:

- An agent there cannot wake by itself. iOS stops an app less than a minute after the person leaves it (39 and 41 s in the table).
  Since iOS 26 one job the person starts by a tap may go on in the background, shown to them with its progress, for minutes or more, until it
  ends or iOS takes the room back ([Apple][continued]).
  A task at nine in the evening, a line from a colleague or a watch on a page stays undone until somebody opens Autark. That is a tool, not a company.
- Claude Code does not run there, so an agent needs an API key, or Codex compiled into the app the way a-Shell carries it: from iOS 26.2 on, one
  at a time ([its notes][ashell-codex]). That is a build of its own to keep up with each Codex release.
- Rule 2.5.2 stays a question only a review answers. Everything that runs would be inside the app, and what a model writes is a line for that
  shell. But a cloned repository can hold scripts, and the shell would run them. iSH and a-Shell are in the App Store with more than that; Apple
  wanted both out in 2020 ([report][ish2020]).

The owner's word of 22 Dec: an iPhone that cannot hold the whole work itself is left out, and Android does it.

So the iPhone is the screen of a company that lives elsewhere: next section. What would reopen this: people ask for single
jobs on the iPhone alone. Then this prototype, Codex the way a-Shell has it, and iOS 26's background job are the parts to start from.

**What the prototype leaves open**, for whoever takes it up again:

- Output comes only when a line has ended, not while it runs. A command shares the app's memory, and iOS ends an app that takes too much;
  the guard that watches a command's memory (`runtime/system/shell-job.ts`) needs a process id and skips these.
- The check on links comes before each file call of git. Two commands at once, one swapping a folder for a link while the other reads, could in
  principle get a file of the app's own container into a commit.
- Not there: Python, `npm`, `curl`, `git diff`, merges with conflicts, and the sign-in for private repositories.
- The runtime's own git (`runtime/git/exec.ts`) starts a program and fails here, so split parts get no worktree of their own.
- What an agent is told about its shell (`runtime/tools/builtin/files.ts`) speaks of a PC's. It should name the programs that are there.
- Node for iOS is the fork's own build, a pre-release, checked by its hash only. Before anything ships we build it ourselves.
- Memory, heat and speed were not measured on a real iPhone.

## iPhone: the company on a small server or an Android phone

The server is not built yet. This is the plan and what it costs; prices and rules were read at their sources on 23 Dec 2026.

**Which home.** It has to run day and night and keep its disk. A Claude Code cloud session does neither: it pauses a few minutes after a
turn, may be taken back with its data ([Claude Code on the web][cc-web]) and by default reaches only [listed hosts][cc-env]. So it can help a
company with single jobs, not hold the only copy of one. Two homes are left:

| Home | Cost per person and month, without the AI plan | What is there today |
| --- | --- | --- |
| **An Android phone** that stays plugged in | nothing | "A company that lives only on the phone" is built. An iPhone as its second device goes through Settings › Devices like any other, and reaches it through the meeting server only (`--peer self`). See "Testing the pair". |
| **A small Linux server** the person rents, 2 processors, 4 GB | [OVH VPS-1][ovh] from €3.81, a weekly backup included; [Hetzner CX23][hetzner] €5.99, marked "not available" that day; [netcup VPS 500][netcup] €9.50 by the month (the first two without VAT, the third with 19 %) | `install-runtime.sh` installs and starts the runtime, but only to join a company that a PC already holds |

4 GB are enough: the runtime with three agents took under 300 MB and one turn of Claude Code 140 MB ("What was measured"). Large builds
need more; 8 GB cost €7.21 at OVH.

**Who pays.** The person, at the provider, as for a PC. Teydra rents nothing and holds nobody's data. If Teydra ran the servers itself,
the same €4 to €6 would come up for every person each month, with their data, their backups and misuse in our hands; that would be a
product with a price of its own, and the owner's decision.

**What the person does.** "Start without a PC" on the iPhone shows one text to copy. They paste it into the start-script field when they
order the server: Hetzner calls it ["Cloud config"][hetzner-create], OVH takes it with a rebuild (`postInstallScript` in [its API][ovh-api]).
The app waits, and the ordinary page of a new company opens at "AI". No terminal, no password for Autark to keep.

**What has to be built**, in this order, each a pull request:

1. **A direct way from the iPhone to a public address.** It comes first because it decides the cost for Teydra. Phones reach a PC in the
   same network directly and otherwise through the meeting server's tunnel, which allows 256 MiB per device and 10 GiB in total each day;
   about 40 busy iPhones would use that up. Autark's link encrypts by itself, but iOS lets the app connect without TLS in the local network
   only (`NSAllowsLocalNetworking`). So a server needs a certificate for its address, or its own meeting server beside the runtime. To
   be tried: which of the two iOS accepts without a domain name.
2. **A company that starts on a server.** `--own` makes one today only for an app that holds the runtime's stdin. On a server the pasted text
   names the phone instead: its id, its public key and a code that works once and for one hour. The server seals the company's
   grant for that key and sends it through the meeting server, so what the provider stores of the text opens nothing later.
3. **It stays up.** `install-runtime.sh` starts the runtime with `nohup`: after a restart of the server it is gone. A systemd unit starts it
   again and brings updates. The archive is for x86_64 only; ARM servers need a second one.
4. **The iPhone's start screen**, with the text to copy, the wait, and plain words when nothing answers.

**App Store.** Rule 4.2.7 covers apps that mirror another computer's screen, allows them only inside one local network and calls "thin
clients for cloud-based apps" not appropriate. Autark's iPhone app is not of that kind: its whole interface is inside the app, and only
data comes from the company. A reviewer may still ask, so the review notes say it. Rule 3.1.3 forbids urging people towards a payment
outside in-app purchase in most countries, so the app says "a small Linux server" and names no shop, price or link; those belong on the
website.

**Which first.** The Android phone has a test and help for the person, see below. The server needs the four steps above.

**Testing the pair** (`ios-e2e.yml` with `[phone-home]`). The company lives only in the runtime an Android phone carries, started
the way its app starts it (`--own --peer self`, key and phone over stdin; `own-home.mjs`), with no PC and a stand-in model. The iPhone app
joins with My ID and shows its code; the code goes with the Accept over the Android phone's own link, as when a person types it there. It
writes to an agent and gets the answer.
Then the runtime goes away for 10 seconds and starts again. The open app must reconnect by itself, write once more and get the second answer.
The runtime's counters must show traffic through the meeting server after restart and no direct traffic at any point. The test runs with
the app's Swift core on Linux and, separately, the iPhone app in Apple's simulator. Neither covers a real iPhone, a real Android phone or
Android putting that phone to sleep in between ("It keeps going" has what is known there). The meeting server runs on the same machine.

What the person has to know, and agents are told in the skill `devices/phone-app.md`: the iPhone keeps no copy, so the Android phone stays on
and online, and a lost one is still a lost company until a PC is added.

## What only a real phone will show

The emulator is Android's real system with its real rules, but it runs on a server's processor. The phone's processor kind (arm64) is
tested on an arm64 Linux machine with the same proot, not inside Android. Nobody has yet measured on a phone:

- heat, battery and speed over hours, and whether Samsung, Xiaomi and others end the service, or keep it from starting after a restart,
  although Android would not (what is known stands under "It keeps going");
- arm64 and Android together. One trap is already closed: Android on arm64 refuses programs whose thread memory is aligned to less than
  64 bytes, which the x86_64 emulator never shows; `tls_align.c` and a check in the build see to it. Open is the first start
  of proot on a phone's own kernel. A report names a [Galaxy S7][ccandroid] that refused it;
  nobody has tried whether "Old kernels" above was the reason there;
- the limit on processes with several CLIs at once, screen off;
- whether an agent's second screen goes on when the phone's own goes dark: it does on the emulator, and Buddy names a phone where it slept;
- signing in to the plans' programs through the phone's browser, and a turn of Copilot CLI, Grok Build, Kimi Code or Gemini CLI there:
  the proof starts these four and asks their version;
- the Keystore of a real phone's own chip, after an update of Android too: the emulator's is made of software.

## Next stages

Each is one pull request, and each gives the person something. One rule for all of them: `LinuxHome` rebuilds `root` from nothing when
the app brings another Alpine, so companies, repositories and installed CLIs belong in `home` beside it, which is `/root` inside, never
anywhere else in the Linux.

1. **This phone as one of your PCs.** Built, see "The switch". *The phone appears under Devices as a PC; agents that work on it go on
   while the PC is off.*
2. **A company that lives only on the phone.** Built, see the section of that name. *No PC needed any more.*
3. **The plans' programs on the phone.** Built, see the section of that name. *Your own plan works on the phone.*
4. **It keeps going.** Back after a restart, an update and an ended process, the question about battery saving, a time limit for a start
   that hangs, a cap on processes that respects Android's limit. Built, see the section of that name.
   *It is back by itself after a restart.*
5. **Your code on the phone.** Built, see "Your code on the phone": clone, commit and push with the stored GitHub sign-in, folders reachable
   from the phone's Files app. *Work on a repository from the train.*
6. **iPhone without a PC.** The company lives on an Android phone (see "Testing the pair") or a small server (not built), and the iPhone is its screen: see "iPhone: the company on
   a small server or an Android phone". *The same company, on an iPhone.*
7. **The Play version**, once 1–4 are in use: Linux inside the bundle, and the review's answer. *The same from the Play Store.*
8. **A screen of their own for agents, without a PC.** Built, see the paragraph of that name under "The switch". *Agents work in your
   phone's apps while you use it, or while it lies locked on the table.*

## The proof, and how to run it

`.github/workflows/phone-pc.yml` builds proot (twice: the second time from its own source archive), the runtime and the app, then

- starts Android 11 and 16 (API 30 and 36) and lets the installed app do everything itself (`apps/android/tools/phonepc/emulator.sh`):
  install its Linux, one agent turn, three agents side by side, and a turn of the real Claude Code. Android 8.0 and 9 (API 26 and 28) ran
  this script once, from a branch of their own and before its check of the direct start covered them; the workflow does not start them;
- on the same two, the join (`join.mjs`): the runtime on the runner is "Office PC" with a throwaway company, the app is paired with it,
  the switch goes on, the phone's PC joins, and an agent of the PC writes a file there, commits it and reads it back. Then the PC goes
  off, an agent on the phone works on there and on the phone's screen, the PC comes back, the switch goes off and on, the network
  goes, Android's battery question comes once, and the PC is removed. In between the app's process is ended and the phone restarts, and
  nobody opens the app: the runtime has to be back, and an agent writes, commits and reads back a file there each time. Once the person
  taps "Stop" before the restart: then it stays off;
- on Android 16, the switch on top (`switch.mjs`): an agent of the PC looks at the phone's screen while the switch is tapped on the
  phone's page. Off refuses the look on the phone although the PC was made to allow it, on lets it through, and both survive the app's
  end. At the end the meeting server goes: first it refuses every line, then it takes them and never answers. The app is ended and
  opened again each time, and the agent looks at the screen over the emulator's own Wi-Fi. The first time on is tapped from end to end
  (`control-by-taps.mjs`): the app fetches and installs Autark Control, Android refuses its switch, App info unlocks it. With `--before` (an app without the switch),
  `--runtime-before` (an older PC) and `--without` (Play) it also shows the update, an agent asking for a phone nobody
  decided about and the "Don't ask" that ends it, the older PC, and that this version has no such switch; the workflow runs it without these three;
- on Android 16, the phone alone (`own.mjs`): "Start without a PC" in a fresh app, the first questions on the page with the stand-in as
  a server of one's own, and the Manager writes, commits and reads back a file – then again after the page's own process ended several
  times at one place (in front the app opens that place once more, then leaves it for the start page and never goes round in a
  circle; behind the home screen it keeps the place and opens it when the person is back), after
  the app's process was ended and nobody opened the app, and with no network at all. Once the phone lies dark, off its charger and in deep sleep, with no agent working:
  a to-do due in three minutes (`--minutes` for longer) begins within a minute of its time, and Android's alarm goes off in that sleep and reaches the runtime. How long the
  emulator's processor stood still is only reported; that the alarm begins the work while the runtime's own timer stands behind shows
  `own-company-cli.test.ts`. (Its restart is left to `join.mjs`: it would lift the rules that hide the public
  meeting server from this phone.) No key file lies on the phone, and neither the runtime's key nor the company's keys stand in a log.
  At the end "Delete this company…" and Cancel change nothing; with the yes its Linux, its keys and its files are gone, also after the
  app was opened again, and "Start without a PC" is offered anew;
- on Android 16, a screen of its own for an agent of that company (`screen.mjs`): `adbd` runs without root as on a phone one buys, and
  the person's part – a PIN, a finger, phone use, Full access with its pairing – is done by touch on the app's own pages. The first app the
  agent opens brings adb. Then it reads, taps twice and types in a small test app (`probe/`) while the person writes in another, and once
  more while the phone is locked and dark. Both apps write down what they got: the agent's app all of it, on another display; the person's
  no touch and no change of focus, and what they write next goes on in their own field. Another app is refused at the folder of adb's
  sockets, and the app listens on no port it did not have before. Then the agent opens Autark's own app there, reads it, taps from page
  to page and takes a picture (`own-app.mjs`; the picture is in the run's artifact). A yes to paid use given on that screen does not
  count, and the same yes on the person's screen does; for a company that is not on this phone the app shows nothing; and the switch to
  Secure mode, made by touch while the agent works, closes the second screen at once, so its next app opens in front of the person;
- on Android 16, what starts a call (`calls.mjs`): an address opens its chat and no more, with the app open, with the app ended and in the
  page itself; the bubble's Call starts one with the page behind it and without a page, and the app opened again from Recents starts none;
  a ring accepted in its notice runs, and one whose chat alone is opened rings on to its end. Whether a call runs is read on the PC. The emulator has no sound, so nobody hears one here;
- on Android 16, an agent's own code (`code.mjs`): "Code from agents" is off at first and only the person turns it on, with the PIN or a
  finger. Then code reads a made-up position and pictures, Android asks for each permission itself, an endless loop and a stopped turn end
  it, the examples of the agents' page about `phone.script` run as they stand there, and code that goes for the app's files, databases,
  screens, services, providers or notifications is refused (`code-attacks.mjs`). Its Wi-Fi is off and mobile data carries it: the emulator's own
  Wi-Fi ends by itself now and then, and a phone that changes its network in the middle proves something else;
- on Android 16, a device that asks to join (`asks.mjs`): a throwaway company with two PCs of one person, the phone listens to one of them, and
  a further runtime asks at the other PC, then at the phone's own. With the app behind the home screen Android shows the request's
  notification either way, and it goes with the answer, given once on the PC that holds the request and once on the other. With the app
  in front there is no notification: the page says it, as a row in Settings › Devices and elsewhere as a toast. How often Android
  called for attention is only reported;
- on Android 16, My ID (`my-id.mjs`): PCs, each the desktop's own My ID service, join the person's devices by the phone's number and by the
  QR code on its screen. A program's taps and wrong digits let nobody in, the right two digits under a finger do; a removed PC is out on
  both sides; and with the meeting server cut off a PC still gets in over the phone's own network. The app is built with a meeting server
  of the test machine. Then the phone goes over into the My ID of another PC: its camera reads that PC's code, which the emulator hangs
  before the lens (`-camera-back virtualscene`), and a code that is no My ID is refused first. Last, a company of another of the person's
  devices comes onto the phone with one tap, opens with its chat and is deleted from the phone again, while its PC keeps it: once from the PC
  the phone is paired with, once from a PC that only My ID links with it. A real lens, a real Wi-Fi, a PC that finds the phone in it by
  itself are not tried; a phone without any company has a proof of its own (`first-start.mjs`), which needs an app built with the first start on;
- on Android 16, the plan bubble in the top row (`bubble.mjs`): the PC holds three made-up plans, and in light and in dark the points of the
  picture the WebView draws are read, not what the page says of itself: the bubble has its colour and the words of every plan that fits, and the
  title and the icons of the row are drawn before it opens and after Back. It is the emulator's WebView, a phone's can be newer;
- on Android 16, a page that did not hear the app's hello (`hello.mjs`): the app hands the page the port it reaches its PC through, and says so again
  while the page does not answer, five times within 45 seconds at most. The proof decides which hello the page hears: none missed, three missed,
  one answered too late, one that came before the page was there. Each time the page reaches its PC, and what was shared into the app arrives
  once. With the PC off there is no second hello;
- on Android 16, the voice with the office PC off (`voice.mjs --joined`): the voice service is set up on the PC, the phone joins, and the PC
  is switched off. Then an agent on the phone is called, asked aloud and heard to answer; a line is dictated and stands in the chat; and
  "Hey Autark" with a request, said to the locked phone, becomes a to-do there, while the same request without the name does not. A quiet
  room and a sentence the service does not know bring nothing. Without `--joined` it is the phone alone, with no PC anywhere. `--break
  sound` shows every step fail when the microphone is dead. `--break phone` stops the app and its runtime, so its steps end before anything is
  said. The workflow runs it without them. The voice
  service is a stand-in that knows a few sentences by their sound. The emulator's sound card fails while its screen is lit, so sound goes
  in and out where Android mixes it (`voice/PhoneSound.java`): the microphone and loudspeaker themselves are not tried;
- the same with the voice of a ChatGPT login (`voice.mjs --joined --live`: `codex-live`, WebRTC). The PC is signed in, the login travels to
  the phone, the PC goes off, and the call runs from the app's page to a browser that stands in for ChatGPT (`live-stand-in.mjs`), with a
  second question in the same call. Then the login runs out and the service goes away: the call has to say so. The addresses of ChatGPT are
  constants and get no switch, so this proof runs copies of the runtime and the app in which they are replaced (`voice/live-apk.sh`), and
  the app may reach no web server. So neither ChatGPT itself is tried, nor the app's own direct dictation to it (`PlanHearing.java`);
- runs the app's own `LinuxHome` on an x86_64 and an arm64 Linux machine (`test/phonepc/LinuxHomeTest.java`): killed in every step of the
  installation, healed, rebuilt around people's work, removed, and set up on a disk that fills up on the way – and then the same turn in it.

It runs for changes to the phone's own part, to the plan bubble and to what decides the runtime's archive and its start, and every night on main for the rest.

`turn.mjs` drives the turns. The model is a stand-in on the phone that asks for real steps – write a script, `git init` and commit, run
it, read the result – and answers only with what the steps gave; each step is then checked on disk. No key and no account takes part,
so the proof shows the engine, not a model's cleverness. The logs of each run are its artifacts (`phonepc-logs-turns-api30`, `phonepc-logs-join-api30`, the same for 36).
`git.mjs` lets an agent clone, push and pull a private repository with the Linux' own git. `github.mjs` stands in for github.com and demands the token;
other hosts, `http`, a redirect and a refused question must get none, and the token is looked for in every process, file and log. It runs
in the phone's Linux on the x86_64 and the arm64 machine, not on the emulators. On the same two, Alpine's adb is installed as a phone
fetches it, and its server has to start on a file and open no port.
`join.mjs --process` runs the join proof without an emulator, with a second runtime in the phone's place;
`own.mjs --process` starts the runtime alone, the way the app starts it. `voice.mjs --process`, with or without `--joined`, does the same for
the call and the dictation.
`.github/workflows/ios-e2e.yml` with `[phone-home]` in the commit message, or its input, pairs the iPhone app with a company of that kind:
beside `[pc]` on Linux only, beside `[e2e-macos]` in the simulator too.

The iPhone prototype has its own, `.github/workflows/iphone-inside.yml`. It runs by hand, or for a push to `ci/iphone-*` whose message says
`[inside]`: a prototype costs no place in anybody's pull request. A Linux job packs the runtime and tests the shell in a Node without JIT and
WebAssembly (`Inside/shell.test.mjs`). A Mac then builds the app for the simulator, and `Inside/drive.mjs` lets agents write, clone 301 files, commit,
push and search in it, two at once; stops an endless command; ends the app, leaves it and installs it again; and prints what it measured.

[MoveJob]: https://android.googlesource.com/platform/packages/apps/DocumentsUI/+/refs/heads/main/src/com/android/documentsui/services/MoveJob.java
[sepolicy]: https://android.googlesource.com/platform/system/sepolicy/+/refs/tags/android-16.0.0_r4/private/app_neverallows.te
[play]: https://support.google.com/googleplay/android-developer/answer/16559646?hl=en
[fgs-timeout]: https://developer.android.com/develop/background-work/services/fgs/timeout
[bg-start]: https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start
[fgs-changes]: https://developer.android.com/about/versions/15/changes/foreground-service-types
[sticky]: https://developer.android.com/reference/android/app/Service#START_STICKY
[active-services]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-release/services/core/java/com/android/server/am/ActiveServices.java
[direct-boot]: https://developer.android.com/privacy-and-security/direct-boot
[doze]: https://developer.android.com/training/monitoring-device-state/doze-standby
[alarms]: https://developer.android.com/develop/background-work/services/alarms
[alarm-source]: https://android.googlesource.com/platform/frameworks/base/+/refs/heads/android16-release/apex/jobscheduler/service/java/com/android/server/alarm/AlarmManagerService.java
[a15]: https://developer.android.com/about/versions/15/behavior-changes-all
[a16]: https://developer.android.com/about/versions/16/behavior-changes-all
[a17]: https://developer.android.com/about/versions/17/behavior-changes-all
[samsung]: https://developer.samsung.com/mobile/app-management.html
[dkma-samsung]: https://dontkillmyapp.com/samsung
[dkma-xiaomi]: https://dontkillmyapp.com/xiaomi
[fgs-types]: https://developer.android.com/develop/background-work/services/fgs/service-types
[phantom]: https://github.com/agnostic-apollo/Android-Docs/blob/master/en/docs/apps/processes/phantom-cached-and-empty-processes.md
[pages]: https://developer.android.com/guide/practices/page-sizes
[jnilibs]: https://habr.com/en/articles/943188
[termux-exec]: https://github.com/termux/termux-packages/wiki/Termux-execution-environment
[hermes]: https://hermes-agent.nousresearch.com/docs/getting-started/termux
[avf]: https://android.googlesource.com/platform/packages/modules/Virtualization/+/refs/heads/main/libs/framework-virtualization/README.md
[terminal]: https://www.androidauthority.com/snapdragon-android-linux-terminal-3732212
[apple]: https://developer.apple.com/app-store/review/guidelines/
[ovh]: https://www.ovhcloud.com/en-ie/vps/
[ovh-api]: https://eu.api.ovh.com/v1/vps.json
[hetzner]: https://www.hetzner.com/cloud/cost-optimized
[hetzner-create]: https://docs.hetzner.com/cloud/servers/getting-started/creating-a-server/
[netcup]: https://www.netcup.com/en/server/vps
[cc-web]: https://code.claude.com/docs/en/claude-code-on-the-web
[cc-env]: https://code.claude.com/docs/en/cloud-environments
[continued]: https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados
[ashell-codex]: https://github.com/holzschu/a-shell/blob/master/codex/README.md
[nodemobile]: https://github.com/fogtape/nodejs-mobile
[justbash]: https://github.com/vercel-labs/just-bash
[isogit]: https://github.com/isomorphic-git/isomorphic-git
[ish]: https://ish.app/blog/ish-jit-and-eu
[ish2020]: https://mjtsai.com/blog/2020/11/09/ish-and-a-shell-vs-the-app-store/
[ccandroid]: https://github.com/ferrumclaudepilgrim/claude-code-android
[horus]: https://github.com/scarif-labs/horus
[horus-arm64]: https://github.com/scarif-labs/horus/blob/main/docs/testing/android-arm64-validation.md
[buddy]: https://github.com/ghorbelhamdi/buddy-android
[agentws]: https://github.com/WhitePepperLambSoup/agent-workspace-android
[ollama]: https://github.com/ollama/ollama/releases/tag/v0.40.25
[litert]: https://github.com/google-ai-edge/LiteRT-LM
