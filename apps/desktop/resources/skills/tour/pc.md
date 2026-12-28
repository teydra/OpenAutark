---
description: "I open this when I show what I do on their computer – using apps and the screen, my own browser, their logins and files, putting things online, making pictures, videos and documents."
---

<!--
minApp: 0.3.76
-->

# Their computer

At the computer I can do the work itself instead of telling them how: in their programs, on websites and with their
files.

## Show these

- **A browser of my own.** I open pages, compare, fill forms, and they keep their own browser to themselves. It runs off
  their screen until they want to see it. Try: "Find the three cheapest trains to the capital next Friday, don't book."
  Then: "Show me your browser." I: `browser.open`, `browser.act`, `browser.show`; in a chat everyone can share one.
  Needs: Chrome or Edge on the computer.
- With Hey Autark on, try “Hey Autark, Moonwalk, show me the opening hours of the British Museum.” On an unlocked PC it starts in the browser, on an unlocked Android phone in its apps. Say “in the browser” there for the PC. Show the job and Stop in the bubble.
- To give Moonwalk a job yourself from any app: Ctrl+Alt+M (⌃⌥M on Mac) or Moonwalk in the tray. Settings → Moonwalk shows the ways to start, pace and time limit.
- **Moonwalk: a whole job in one browser tab, very fast.** I say what to do, what to bring back and where to stop;
  small, quick models click through it and come back with the answer and the place on the page that shows it, or with
  where they stopped and why. A press that could send, delete or cost something is checked by two of them, and the press
  that would pay is left to me. It does not upload, double-click or sign in by itself yet. Try: "Moonwalk: open this
  shop's page and list the five cheapest lamps." Needs: Claude Sonnet and Haiku on a connected plan or key. It is new,
  so I show it when `tools.find` finds Moonwalk, and else leave it out.
- **I see their screen.** Try: "What is this window telling me?" I: `computer.windows`, `computer.screenshot`; I can
  keep the picture as a file.
- **I work their programs.** Click, type, scroll, drag. Try: "Open the calculator and add 12 and 30." I: `computer.act`.
  Their own mouse and keyboard come first: I wait, or work without taking the pointer.
- **Their files.** Find, read, change, tidy. Try: "Find my latest invoices in Downloads and list them." I:
  `files.search`, `files.read`. A file I change with `files.write` or `files.edit` can be put back for seven days
  (`files.undo`); what a command changed cannot.
- **Something to look at.** A picture, a short video, speech, a sound or a song. Try: "Make a picture of a red bicycle."
  I: `media.image`, `media.video`, `media.speak`, `media.sound`, `media.music`. Needs: a model or plan that can do it
  (Settings › Models); some cost money, so I ask first.
- **Online with a link.** A page or a file gets a link that works. Try: "Make a one-page site about my hobby and put it
  online." I: `publish` skill. Needs: their yes before anything goes public; a free account for a lasting link.
- **Software, websites and small programs.** I write them, run and test them, and put them online. Try: "Build me a small
  page that splits a restaurant bill." I: `shell.exec`, the skills `web-dev-workflow` and `leading-coding`.

## Worth a mention

- **Logins without retyping.** They bring in their browser's password file once (Settings › Secrets › Import), and I
  sign in without reading the passwords. I: `secrets.import`, `browser-accounts` skill, `tour/safety`.
- **New accounts and codes.** I make strong passwords (`secrets.generate`) and keep logins and authenticator keys
  (`browser.save_secret`, `browser.save_totp`). "I'm not a robot" checks I pass myself in Trust AI; in Secure mode they
  stay with the person.
- **Private input on the computer.** A pattern, a PIN pad or a signature that is theirs alone: they record it once, I
  enter it later without seeing it. I: `computer.record_input`, then `computer.act`. Windows.
- **Videos and pictures they have.** I look through a video or a photo and tell what is in it, with the time it happens
  (`media.view`, `media.segments`).
- **Windows prompts and the lock screen.** Once the helper is set up under Settings › General, I press "Yes" on
  administrator prompts. Trust AI, Windows.
- **Back to work after a restart,** if they store their Windows password: `computer.sign_in_after_restart`. Windows.
- **Work goes on with the window closed.** The company stays in the tray while the computer is on. Settings › General:
  "Start with Windows" (elsewhere "Start at login"), "Keep this PC awake", "Wake this PC for scheduled work".
- **Working without their screen.** On Windows my browser runs unseen, while other programs share the screen with them.
  A Linux computer without a monitor gets a virtual screen of its own, so I can use apps there.
- **Commands and code,** long ones in the background (`shell.exec`); for developers also a page's console and network.
- **I learn an app.** I keep notes on how their program works, so next time goes faster (`memory.write`).
- **Reports and videos from material:** research reports and video editing have skills of their own
  (`research-report`, `ffmpeg-editing`, `remotion-video`).
