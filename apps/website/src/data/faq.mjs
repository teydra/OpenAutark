// Owns: the questions people (and AI search) ask, `home: true` = the short list of the most asked ones
// (shown on the home page until 26.11.2026; the short home page links to /faq/ instead).
// `id` = the answer's own address, /faq/#<id>; a browser opens the closed question it points into.
// Never: markup; answers are plain text so they work in HTML, JSON-LD and llms.txt alike.
import { release } from '../config.mjs';
import { iphoneCodeNote } from './install.mjs';

const { app } = release;

export const faq = [
  { home: true, q: 'What is Autark?',
    a: 'Autark is a desktop app that gives you your own AI company: a manager, specialist agents and a private secretary. You talk to them in chats and drop tasks into one inbox. They pick up the work, delegate it among themselves, finish it and write it down, and they wake up on their own when something needs doing.' },
  { home: true, q: 'Is it free?',
    a: 'Yes. The app is a free download with no account and no subscription from us. The AI work runs on the plans you already have (for example a ChatGPT or Claude plan), on your own API keys or on local models, so you pay your AI providers directly.' },
  { home: true, q: 'Which AI subscriptions does it use?',
    a: 'ChatGPT plans through OpenAI Codex, and paid Claude plans through Claude Code, both via the official command-line tools of each provider. Gemini CLI, GitHub Copilot CLI and Kimi Code are built in too, but we have never seen them in a live run. The Claude Free plan cannot run agents.' },
  { q: 'Do I need API keys?',
    a: 'No, not if you have a ChatGPT plan or a paid Claude plan. API keys and local model servers (Ollama, LM Studio, llama.cpp, vLLM) are optional and early: built, with no recorded live run yet. An AI provider the app does not know works if it speaks one of the supported protocols: it is one entry in settings.json.' },
  { home: true, q: 'What can agents do on my PC?',
    a: 'That depends on the mode you choose on the first start. In Trust AI mode agents can do everything your user account can: read and change your files, run commands, use a browser and every secret in the catalog; agreements you write steer them. In Secure mode, the preselected one, the app asks you before every command, and before apps, your phone, messages, posts and sign-ins; a declined step does not run. Searching the web stays open there; a site not on your list asks first, and one you allow always stays open. If a PC holds something you cannot risk, give the app its own Windows user or a virtual machine.' },
  { home: true, q: 'Can agents spend money or delete things?',
    a: 'In Trust AI mode, yes. There is no money limit; you can set spending to Ask, and then the app asks before a stored card is used or a pay or order button it recognises in its browser is clicked. In Secure mode the app refuses both, and with the default switches it asks you before any command runs. A payment the app cannot see or recognise, for example in another app or behind an unusual button, is not stopped by code in either mode. How agents weigh a purchase is written in a skill with reference points such as about 20 euros, and the rules ask them to check target, amount and recipient once before something they cannot undo. That is guidance you can edit, not a lock. In Trust AI mode an agent can pay with anything it can reach, such as a card you saved in the catalog or a shop where its browser is logged in.' },
  { home: true, q: 'Does my data go to your servers?',
    a: 'No. No Autark server holds your data and the app does not track you: its only report about use is an anonymous count (no ID, no content); our meeting server only connects your devices and passes end-to-end encrypted traffic. Chats, tasks, memory, agents and the secrets catalog live on your own computer. Everything an agent works with goes to the AI provider you connected, including private files if it opened them. The access page lists every other place something leaves your PC.' },
  { q: 'How are my passwords and keys handled?',
    a: 'They are encrypted with your operating system’s protection. Agents refer to them by ID, such as secret://github, and the app fills the value in at the last moment, so values stay out of prompts. Known values are masked in output. A command that receives a value can still do anything with it, and a password lying in a plain file on your disk is open to agents like any other file.' },
  { q: 'Does Autark read my ChatGPT or Claude password or tokens?',
    a: 'The app does not. You sign in through the official command-line tools of each provider, each added account in its own folder, and Autark does not read, copy or forward those tokens. An agent with full access could open those folders like any others.' },
  { q: 'How do I stop everything at once?',
    a: 'Use "Stop all agent work" in the tray, in the list behind the chat header’s live line or in the command palette, or press Ctrl+Alt+Shift+X while agents work. Every agent on this PC stops, and it stays that way after a restart until you resume. It does not reach work running on another PC or a script an agent left running on its own, such as a WhatsApp bridge, and it does not undo what was done.' },
  { home: true, q: 'Do agents keep working when I close the window?',
    a: 'Yes. By default the app keeps running in the system tray, and agents wake up on schedules, messages and events as long as your computer is on.' },
  { q: 'What does "proactive" mean here?',
    a: 'Agents do not wait for a prompt. A schedule, a timer, a new task, a message or an event wakes them up. They decide what to do, do it, and can plan their own next step, for example a morning briefing, a follow-up email or a check on a running job. How much they do on a vague request still varies by model and by run.' },
  { q: 'What happens on the first start?',
    a: `${release.renamed ? 'A short start:' : 'The new short start ships with the next release:'} a short tour, connect one AI, type your name and company, choose the mode (Trust AI or Secure), press Start. The manager’s first message then asks a few questions: which language to use, how independently to work, whether to set up this PC itself, what to call the team and how to build it. Answer what matters to you; the rest it decides. Afterwards it points you to the two models it still needs, one for decisions and one for search.` },
  { id: 'german', q: 'Can I work with Autark in German?',
    a: 'Yes. The app itself, with its menus and buttons, is in English. Your team of agents can work and answer in German and many other languages: write to them in German, and they answer in German. How well they write a language depends on the AI model you connect.' },
  { q: 'Can the AI change the app itself?',
    a: 'Yes, because the app is a set of open files: settings.json, skills, memory, connectors, theme.css and its prompts. Your agent edits them or calls the running app. It can add an AI provider, restyle the window or add a small script, without a connector being built for it first.' },
  { q: 'Which platforms are supported?',
    a: `Windows, macOS and Linux get the same app; a new version can reach one system before the others. Windows is where it is developed and tested most. ${release.renamed ? '' : 'On macOS updates are a manual download for now. '}On Linux computer control needs X11 for input, and the AppImage needs libnss3, libasound2 and a system keyring (Ubuntu 24.04: sudo apt install libnss3 libasound2t64); libfuse2 is not needed.` },
  { q: 'Why does Windows warn me about the installer?',
    a: 'The Windows installer is code-signed (publisher: Open Source Developer Meral Anna Hees). Because the certificate is new, SmartScreen may still show “Windows protected your PC” once: choose "More info", check that the publisher is Open Source Developer Meral Anna Hees, and only then choose "Run anyway". Otherwise choose "Don’t run". Smart App Control usually lets signed files through, but that is no promise. You can check the file against SHA256SUMS.txt from the same release.' },
  { q: 'Why does my Mac refuse to open it?',
    a: 'Both downloads contain the same app, notarized by Apple. If macOS blocks Autark, contact us rather than disabling security checks.' },
  { q: 'How do updates work?',
    a: `The app checks GitHub Releases every minute while the window is open and every 15 minutes from the tray. On Windows and Linux a small icon appears when an update exists; one click downloads it, verifies it against the SHA-512 in the update manifest, installs it and restarts. ${release.renamed ? 'On macOS the app replaces itself where macOS allows it, and otherwise the icon leads to the download. A Mac with a version from before the rename gets this one once by hand.' : 'On macOS the icon leads to the download for now, and you replace the app by hand.'}` },
  { q: 'Can I use it from my phone?',
    a: 'Yes. On Android, start with Lite on the download page. On an iPhone, install the app from the App Store. Then, on a computer where you’re already signed in, open the profile menu: My ID stands under your name (before version 0.3.77 in Settings › Devices). In the phone app, scan its QR code or enter the ID. Back on the computer, open Settings › Devices, type the code shown on the phone and choose Accept. The phone joins your whole company, not just one computer. On Android, the whole version lets agents use the phone’s screen if you allow it. Your devices connect directly when they can. Otherwise the meeting server forwards their encrypted traffic. Agents and data stay on your own computers.' },
  { q: 'Can colleagues join my company?',
    a: 'Yes. A colleague enters your Company ID on their own device. You find it in Settings › Team under Add a person (before version 0.3.77 in Settings › Devices). On your signed-in PC, type the code their device shows and accept them as a new person.' + (iphoneCodeNote && ` ${iphoneCodeNote}`) + ' They work in the chats and tasks they belong to, next to your agents, and the data stays on your company’s devices. This is early: it is built for one person first.' },
  { q: 'What hardware do I need?',
    a: 'Autark is built and tested against an ordinary 8 GB RAM laptop. The heavy AI work happens at your AI provider, unless you choose a local model.' },
  { q: 'Is Autark open source?',
    a: `Yes. The source code is public under the Apache-2.0 license at ${release.repoUrl}, together with the installers and the shared library of skills.` },
  { q: 'Who makes Autark?',
    a: 'Teydra Lab from Austria, founded by Stanislaus Hees. Autark grew up in Meta Jarvis, the Teydra Lab family of projects around AI agents and the human who stays in charge of them.' },
];
