# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: **Security → Report a vulnerability** in this repository
(a private advisory that only the maintainers see). No GitHub account, or the button is missing? Write to
**hello@teydralab.com** with "Security" in the subject. Please do not open a public issue for them.

Helpful in a report: the Autark version (Settings → About), the operating system, what an attacker can reach or do, and
the steps to see it. You get an answer within a few days; a fix ships as a normal update, which installed apps pick up
by themselves.

## What is in scope

- The desktop app and its downloads in this repository's releases (Windows, Mac, Linux), the Android app, the iPhone app
  and the web app a PC serves to a phone.
- The connection between your own devices: end-to-end encrypted. Since 0.3.78 they connect directly and the meeting server
  only introduces them; for older versions it still forwards encrypted bytes it cannot read.
- The release workflows in `.github/workflows/` and the check of `library/` pull requests.
- Anything in the public library that exposes a secret or personal data: report it the same way, and we take it out of the
  library. Older copies can remain, for example in the Git history, so replace a secret that got out.

## How Autark handles secrets

- Sign-ins to AI plans have their own section: [Sign-ins to AI plans](#sign-ins-to-ai-plans).
- Stored secrets are encrypted with the system keychain (Windows DPAPI, macOS Keychain, the Linux secret service).
  Agents see a secret's ID, never its value; logs and prompts carry no secret values.
- Every download the website offers is listed with its SHA-256 in [`SHA256SUMS.txt`](https://openautark.com/get/checksums), and the updater checks the SHA-512 of each update file
  before it installs it.
- Between versions Autark also fetches newer agent instructions, skills and tasks that we publish on GitHub (branch
  `texts-feed`). It takes only what is signed with our key, and never a text about security. There is no switch for it
  ([how it works](docs/TEXT-FEED.md)).
- Autark's own access values are masked like stored secrets (see "Masking what a tool prints" below): the owner token of
  the running app, the owner tokens in the `runtime.json` of every company on the PC and the wake key in `wake.json`.

## Sign-ins to AI plans

You sign in through the providers' own command-line tools (Codex, Claude Code and others), and each account you add has its
own folder. What Autark itself does with those sign-ins:

- **It uses the ChatGPT sign-in directly.** For small decisions, dictation and live voice, Autark reads the access token
  that Codex keeps and calls OpenAI with it itself, without starting Codex. Codex alone renews it. Autark uses no other
  provider's plan sign-in this way; Claude's goes only through Claude Code.
- **Three of these addresses are not documented by OpenAI:** small decisions go to
  `chatgpt.com/backend-api/codex/responses`, dictation to `chatgpt.com/backend-api/transcribe`, and live voice is set up
  at `chatgpt.com/backend-api/codex/realtime/calls` (its control connection uses `api.openai.com`). What goes there is the
  text to decide on, the recording to write down and the call itself. OpenAI can change or close them at any time.
- **It copies sign-ins between PCs.** If you link another PC of your own, the sign-in files go there so that the plan works on
  both. PCs of other people in your company get them only if you choose to share that plan with them; whoever has the
  copy can use your plan. Sign-ins that macOS keeps in its Keychain are not copied.
- **Your Android phone.** A paired phone that only shows your PC gets the short-lived ChatGPT access token for dictation,
  never the token that renews it. A company that runs on the phone itself is like another PC of yours: the sign-in files
  are copied to it, renewal token included. If you stored a Deepgram key for live voice, a paired phone gets a ten-minute
  pass for it, or the key itself where Deepgram gives that key no passes.
- **On the way it is end-to-end encrypted.** Your devices check each other's keys when you pair them, so our meeting server
  cannot read a sign-in. Nothing sends one to us.
- **On disk** these files lie as the providers' tools leave them, readable for programs that run under your user account,
  and that includes an agent in Trust AI mode.

The code: [`login-token.ts`](apps/desktop/src/runtime/calls/voice/login-token.ts),
[`lean-codex.ts`](apps/desktop/src/runtime/engines/lean-codex.ts),
[`plan-transcribe.ts`](apps/desktop/src/runtime/voice/plan-transcribe.ts),
[`logins.ts`](apps/desktop/src/runtime/devices/sync/kinds/logins.ts) and
[`voice-plan.ts`](apps/desktop/src/runtime/rpc/handlers/voice-plan.ts).

## Masking what a tool prints

Everything Autark's own tools print – `shell.exec` (stdout and stderr), `files.read`, every other tool result – passes one
redactor (`SecretVault.redact`) before it goes to the model provider, the run journal, a chat or the log. The providers'
command-line programs also have tools of their own: Claude Code reads and searches files with them, some others also run
commands. What those read goes to the provider unmasked. The redactor
knows the stored secrets (shown as `secret://<id>`), the shape of common API keys (`‹secret:stripe-live›` …) and, since
0.3.23, Autark's own access values:

| Value | Where it comes from | Shown as |
| --- | --- | --- |
| Owner token of this app (launch token) | known at start | `‹secret:runtime-token›` |
| Owner token of every company on this PC | `token` in each `runtime.json` (this company, the first one and every `<first> Companies/<id>`) | `‹secret:runtime-token›` |
| Wake helper's private key | `key.pkcs8` in each `wake.json` | `‹secret:wake-key›` |

`runtime.json` and `wake.json` themselves are not changed: the `wf` command line, the app and the wake helper read them as
before; only what leaves through a tool or into a journal row is masked, so a printed `runtime.json` reads
`{"port":…,"token":"‹secret:runtime-token›","pid":…}`. The marks are no handles – nothing can resolve them. A restarted
company writes a new token; the files are looked at again at most once a second (a stat per file, a read only when it
changed), and the last three values per file stay masked, because an old one may still stand in a note.

Known limits – the masking finds a value, not an intention:

- **Split or re-encoded values.** The raw value and its base64, base64url, URL-encoded, hex and spaced/grouped spellings
  are found. A value cut over lines (more than a few separator characters in a row, or a line break inside), written
  in another encoding (gzip, XOR, rot13, reversed, one character per output line) or computed from the value is not.
- **Values shorter than 8 characters** are not masked (they would match ordinary text).
- **About one second.** A token written less than a second before a tool prints it is not yet known; a company that
  starts and whose file is printed within the same second can show its new token once.
- **Other places.** Only Autark's own tool and chat paths are masked. A shell, an editor or a script outside Autark, a
  command that sends the file somewhere without printing it (`curl --data @runtime.json`), and the person's own tools
  see the files as before; the file permissions of `runtime.json` (owner only) are the protection there. A token that
  was printed before this masking existed stays in the transcripts it was printed in; restarting the app issues a new one.
- **The in-memory person token** (`personToken`, never written to a file) and device keys are not part of this list.

## Trust AI mode: no step is held

In Trust AI mode the app asks before nothing: agents work with the rights of your user account, and what you wrote guides
them without blocking them. An agent talked into something by a web page or a mail is not stopped either
([prompt injection](README.md#prompt-injection-what-stops-it-and-what-does-not)). That is how this mode is meant, so it is not a
vulnerability by itself. A way to get past Secure mode, or into someone's Autark from outside, is one.

## Secure mode: known limits

Secure mode makes agents ask before they reach something new. With the web on **Chosen sites** an agent opens a new
site only after you allow it, and the browsers it drives (its own and the tabs it drives in your side pane) hold back
any move of the page to a site that is not open yet – a link, a form, the page's own script and every hop of a
redirect. "Allow once" opens a site for that one call. Some ways out remain, and you should know them:

- **Content inside a page.** The guard watches where the page itself goes, not what an allowed page loads or sends:
  frames, images, scripts and the page's own requests (fetch, XHR, WebSocket) go wherever that page wants. A site you
  allow is trusted with whatever the agent types into it – including sites that host anyone's content (code hosts,
  paste sites, file shares, forms).
- **Search text.** A web search is always open, so the words of a search reach the search provider without asking.
- **Subdomains on "Always".** Allowing a site for good also opens all its subdomains, and `www.` counts as the site
  itself: allowing `www.example.com` opens `*.example.com`.
- **Codex with files open everywhere.** With Files set to all folders, Codex's own file edits run without its sandbox.
  Shell commands never run in it (next point).
- **What a command does.** A shell command is held only by the Commands switch and the folder it starts in: what it then
  reads, changes or sends is not checked against the Files and Web switches.
- **A Moonwalk job you start yourself.** The app does not ask you about its steps. In Autark's browser it leaves the send,
  post, pay and order buttons it recognises for you to press. In other programs and on the phone no code holds such a
  button: Moonwalk does what your job says, also sending, paying or deleting, and is only instructed to ask before such a
  step when the job did not order it. Permission prompts of Windows and Android are left to you.
- **Your own Chrome.** An agent that works in your own Chrome or Edge window does so through the screen (the Computer
  switch). The web guard does not see that window; what an agent does there is limited only by the Computer switch.

## Signing

- **Windows** (since 0.3.15): the installer and Autark's own program files are signed and timestamped with the Certum
  code-signing certificate of **Open Source Developer Meral Anna Hees**.
- **Mac** (since 0.3.30): the app is signed with an Apple Developer ID and notarized by Apple.
- **Android:** the APKs are signed with the project's release key.
- **Linux:** the AppImage and the .deb carry no publisher signature.

On every platform, the checksums above let you verify a download.
