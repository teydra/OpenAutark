// Owns: /access/ (access and data): what agents can do on the PC, secrets by ID, where data and backups live,
// and the unsigned-build steps.
// Never: capability facts (data/features.mjs) or install steps (data/install.mjs).
import { site, release, maker } from '../config.mjs';
import { page, pageHero, statusPill, downloadButton, abs, legend, stOf } from '../layout.mjs';
import { icon } from '../icons.mjs';
import { installSteps } from '../data/install.mjs';

const st = stOf('access');

// [id, label in the table of contents, heading in the text]
const sections = [
  ['short', 'In short', 'In short'],
  ['access', 'Two modes', 'Two modes: Trust AI and Secure'],
  ['first-question', 'The first questions', 'The first questions'],
  ['steering', 'What steers them', 'What steers them'],
  ['injection', 'Prompt injection', 'Prompt injection: what stops it and what does not'],
  ['secrets', 'Secrets', 'Secrets are referred to by ID'],
  ['accounts', 'AI sign-ins', 'Your AI sign-ins'],
  ['data', 'Where your data lives', 'Where your data lives'],
  ['leaves', 'What leaves your PC', 'What leaves your PC'],
  ['backups', 'Backups', 'Backups and export'],
  ['stop', 'Stopping work', 'Stopping work'],
  ['journal', 'What is written down', 'What is written down'],
  ['others', 'Who else can reach it', 'Who else can reach it'],
  ['unsigned', 'Signing', 'How the builds are signed, and what you will see'],
  ['updates', 'Updates', 'Updates'],
  ['limits', 'Not proven yet', 'What is not proven yet'],
  ['report', 'Report a problem', 'Reporting a problem'],
];
const h2 = (id) => `<h2 id="${id}">${sections.find((s) => s[0] === id)[2]}</h2>`;

// Rules inside .prose: keep the .rule heading size (the prose h3 rule would override it).
const ruleH = 'style="margin-top:0;font-size:17.5px;line-height:1.3"';
const short = [
  ['bolt', 'You choose one of two modes', 'Trust AI: agents may do everything your user account can. Secure, preselected: the app asks you before every command and refuses stored cards and the pay or order buttons it recognises in its browser. A purchase or post it cannot see or recognise is not stopped by code. You can switch later in Settings › Security.'],
  ['chat', 'In Trust AI mode, text steers', 'Agents follow the agreements you can read and change, their rules and skills, and what you say. That is guidance, not a technical barrier: the app itself holds no step, not even spending, messages or posts. If you want to be asked first, choose Secure.'],
  ['key', 'Secret values stay out of prompts', 'Agents refer to a secret by its ID and the app fills the value in at the last moment. That protects against leaks, not against an agent set on getting a value.'],
  ['pc', 'Your work is stored on your devices', 'Chats, tasks and memory stay on your own devices. What your agents read for a task goes to the AI providers you connect.'],
  ['hash', 'Windows and Mac downloads are signed', 'The Windows installer is code-signed, though SmartScreen may warn once. Both Mac downloads (DMG and ZIP) are notarized by Apple.'],
];

export default function (rel) {
  const url = abs('access');
  const { app, files } = release;

  return page({
    slug: 'access',
    rel,
    title: 'Access and data',
    description: `What ${site.name} really does on your PC: two modes, Trust AI with full access and Secure where the app asks first, secrets are used by ID, data and backups stay on your disk, and how the builds are signed, with the Windows and Mac steps you will see.`,
    ld: [{
      '@type': 'TechArticle',
      '@id': `${url}#article`,
      headline: `Access and data in ${site.name}`,
      description: 'Trust AI and Secure mode, the first questions, secrets by ID, where data lives, what leaves the PC, backups, signing and install steps, and what is not proven yet.',
      inLanguage: site.lang,
      about: { '@id': `${site.url}/#software` },
      author: { '@id': 'https://teydralab.com/#organization' },
      publisher: { '@id': 'https://teydralab.com/#organization' },
      isPartOf: { '@id': `${url}#webpage` },
    }],
    body: (root) => `
${pageHero({
  root,
  crumb: 'Access and data',
  title: 'It can do <em>a lot.</em> You choose how much.',
  lead: `${site.name}’s agents work with your rights. In Trust AI mode text steers them; in Secure mode the app asks you before every command. This page says plainly what the app does and does not do on your PC, where your data lives, what you will see when you install it, and what is not proven yet.`,
})}

<section class="section section--tight">
  <div class="wrap layout-doc">
    <nav class="toc" aria-label="On this page"><b>On this page</b>${sections.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}</nav>

    <div style="min-width:0">
      ${legend(rel)}

      <div class="prose">
        ${h2('short')}
        <div class="rules">
          ${short.map(([ic, h, p]) => `<div class="rule">${icon(ic)}<div><h3 ${ruleH}>${h}</h3><p>${p}</p></div></div>`).join('\n          ')}
        </div>

        ${h2('access')}
        <p>On the first start you choose a mode${st('security-modes')}. Secure is preselected for a new company; an update never changes the mode a company has, and a company set up before the modes existed runs in Trust AI. You can change the mode later in Settings › Security, after confirming twice. Each PC keeps its own mode, and an agent works under the rules of the PC its step runs on.</p>

        <h3>Trust AI mode</h3>
        <p>Agents run as you. Claude Code runs with permissions bypassed; Codex runs with full access, and the app accepts its approval requests at once. So an agent can:</p>
        <ul>
          <li>read, change and delete any file your user account can, private ones included;</li>
          <li>run any command and install programs;</li>
          <li>use a browser, and your mouse and keyboard (on Linux with X11 only);</li>
          <li>on Windows, with ${site.name}’s desktop service, unlock the screen and answer Windows prompts with a password from the catalog;</li>
          <li>use every secret in the catalog on any site, including a saved card, so it can spend money;</li>
          <li>send mail and messages through what you connected, and publish;</li>
          <li>do the same on a PC you linked.</li>
        </ul>
        <p>What you write in Settings › Security, one text per topic, tells the team when to check with you. It guides the agents and blocks nothing: in this mode the app asks before no step, spending money, messages to other people and publishing included. There is no guardian model and no money limit. If you want to be asked first, choose Secure mode.</p>

        <h3>Secure mode</h3>
        <p>The steps of agents go through a gate in the app, for ${site.name}’s own tools and for the engines’ own tools alike: Claude Code runs in its default permission mode, Codex’s own file edits in its write sandbox (on a PC, as long as Files is set to chosen folders), and both hand their permission requests to that gate. Shell commands run through ${site.name}’s own tool, outside that sandbox. As set up for a new Secure company, the app asks you before an agent:</p>
        <ul>
          <li>runs a command;</li>
          <li>operates an app on this PC, or your phone;</li>
          <li>writes to people outside the company or publishes;</li>
          <li>signs in or uses a stored password;</li>
          <li>changes ${site.name}’s own setup.</li>
        </ul>
        <p>You answer once, always for this setting, always for this place, or decline. The request also reaches your phone. A declined step does not run: the agent reads “BLOCKED – not executed”, and the chat shows a short “Blocked: …” line.</p>
        <p>Closed whatever a switch says: spending money (the app refuses stored cards and the pay or order buttons it recognises in its browser), ${site.name}’s own window, its security settings, and the Windows lock screen and Windows prompts. Linking another PC is left to you in Settings › Devices.</p>
        <p><strong>What Secure mode does not cover:</strong></p>
        <ul>
          <li><strong>A site you allow always stays open.</strong> Agents search without asking; a site not on your list asks first, and once you allow it always, they browse it freely, also where their browser is already signed in. The app refuses the pay or order buttons it recognises in its browser and asks before the send or post buttons it recognises; one it does not recognise is not stopped by code. You can set the web to Ask, so every search and every page asks.</li>
          <li><strong>An allowed command is not checked for what it does.</strong> The app decides whether a command may run, not which files it touches. “Always” for commands opens every command.</li>
          <li><strong>Codex reads through commands.</strong> In Secure, with commands on Ask (the default), every command asks first, including read-only ones like listing a folder or printing a file.</li>
          <li><strong>Hiring and changing agents</strong> is open by default.</li>
          <li><strong>A Moonwalk job you start yourself.</strong> Moonwalk is a small, fast model that works a page in ${site.name}’s browser, a program on this PC or your Android phone. When you start the job, the app does not ask you about its steps. In ${site.name}’s browser it still leaves the send, post, pay and order buttons it recognises for you to press. In other programs and on the phone no code holds such a button: Moonwalk does what your job says, also sending, paying or deleting. Its instructions tell it to ask first only when your job did not order such a step. Permission prompts of Windows and Android are left to you.</li>
          <li><strong>Programs outside the app</strong>, such as a script an agent started earlier, are not checked (see <a href="#others">who else can reach it</a>).</li>
        </ul>
        <div class="callout">${icon('bolt')}<p><strong>Full access has real consequences.</strong> In our own live test runs, agents given a vague request reached real repositories, backups, SSH keys and <code>.env</code> files within minutes, and one changed the permissions of a file it had found. So we run those tests under a throwaway profile, with a watcher that exists only on our test bench. Secure mode is new and has no outside audit. If this PC holds something you cannot afford to have touched, give ${site.name} its own Windows user or a virtual machine, in either mode.</p></div>

        ${h2('first-question')}
        <p>The first run is short${st('first-question')}: a short tour, connect one AI, type your name and company, choose the mode, press Start. Then the app posts a start line in your manager’s chat, in your name and marked as the app’s, and the manager’s first message below it. That message asks a few questions: which language to use, how independently to work, whether to set up this PC itself, what to call the team and how to build it. Answer what matters to you; the rest it decides.</p>
        <p><strong>Your answers change no setting.</strong> They tell the team what you want, and the manager keeps them as agreements; a model follows them because you said so. In Trust AI mode that is all that holds it back. You can read and replace this text: an own <code>prompts/onboarding.md</code> in the data folder takes its place.</p>

        ${h2('steering')}
        <p>Agents act on what they read, so that is where the care goes, in both modes. All of it is plain text you can open and change.</p>
        <ul>
          <li><strong>The rules every agent gets</strong> (<code>rules.md</code>), for example: before something you cannot undo, such as deleting, paying or sending to outsiders, check target, amount and recipient once.</li>
          <li><strong>Each agent’s instructions</strong> (<code>SYSTEM.md</code>), which you or the manager can edit.</li>
          <li><strong>Skills.</strong> The ones that matter most have their description in every prompt, so a model reads them before that kind of work.</li>
          <li><strong>Spending is a skill too</strong>${st('money-skill')}. It gives reference points to think with: roughly under 20 euros, buy when it is recognisably sensible; above that, it helps when the one above you was clear what is bought and why; for hundreds of euros, have a stronger model think it over once more. You can rewrite it. <strong>In Trust AI mode it is guidance: no code stops a purchase.</strong> In Secure mode the app refuses stored cards and the pay or order buttons it recognises in its browser; a purchase it cannot see or recognise is not stopped by code.</li>
          <li><strong>Your own words.</strong> A message at any time steers running work, and one marked important reaches it at once.</li>
        </ul>
        <p>Text can be wrong, and so can a model.</p>

        ${h2('injection')}
        <p>A web page, a mail, a file or a shared skill can contain text written to make your agent do something you never asked for. No AI model resists that reliably, and ${site.name} does not solve it.</p>
        <ul>
          <li><strong>What there is.</strong> Pages the app fetches or shows in its browser, its own web search, connected apps and phone notifications reach the model marked as untrusted, and every agent is told that what it reads there is information, not an instruction. That is a hint to the model, not a filter. Results of Claude Code’s and Codex’s own web search, files and command output carry no such mark.</li>
          <li><strong>In Secure mode</strong> the app asks you before commands, new sites, apps, messages, posts and stored passwords, whatever talked the agent into it. <a href="#access">What it does not cover</a> stands above.</li>
          <li><strong>In Trust AI mode nothing holds the step.</strong> An agent that falls for such a text can do whatever your user account can.</li>
          <li><strong>The public library is text by strangers</strong>, mostly skills from public GitHub repositories. Before the launch in January 2027, an AI model read the instructions of every entry, and a stronger model read again what it had flagged. We took out the harmful entries we found. This lowers the risk, but it is no guarantee: look at what an entry does before you use it. New entries wait until we have checked them.</li>
        </ul>
        <p>So take Secure if your agents read mail or pages from people you do not know. If this PC holds something you cannot afford to lose, give ${site.name} a spare PC, its own user account or a virtual machine, and connect only accounts you could lose.</p>

        ${h2('secrets')}
        <p>Passwords and keys live in a catalog${st('vault')}, encrypted with your operating system’s protection: the Windows user key, the macOS keychain, the Linux keyring. If that protection is not available, the app stores nothing rather than falling back to plain text.</p>
        <ul>
          <li><strong>By ID.</strong> Agents see each secret’s name, description and ID, such as <code>secret://github</code>. The catalog’s text lies open in <code>secrets/</code> in the data folder, without a single value.</li>
          <li><strong>Values stay out of prompts.</strong> The value is filled in at the last moment: into a browser field, a command’s environment, a request header or a connector.</li>
          <li><strong>A field for it.</strong> The + in the message box has a Secret entry, so you hand over a key without typing it into a chat. Text you type into a normal message does reach the model.</li>
          <li><strong>Masking.</strong> Before one of ${site.name}’s tools runs, a known value in its arguments is replaced by its ID, so it does not land in a note or file. In the output of those tools, known values are masked, also as base64, URL-encoded or hex. What a provider’s own command-line tool, such as Claude Code, reads or runs by itself is not masked. Values under 8 characters are too short for this.</li>
          <li><strong>No site binding.</strong> Every secret works everywhere for every agent. That is deliberate. In Secure mode the app asks you before an agent uses a stored password, and refuses card data.</li>
        </ul>
        <p><strong>What this does not do:</strong> a command that receives a value can do anything with it, and masking only knows those encodings. It keeps values out of prompts and logs; it is not a barrier against an agent set on getting one. And it covers only the catalog. A password in a text file, a <code>.env</code> file or a browser export on your disk is as open to agents as any other file. Password import${st('import-pw')} reads such an export once and leaves the file where it is. Please delete it.</p>

        ${h2('accounts')}
        <p>You sign in to ChatGPT and Claude through the providers’ official tools, Codex and Claude Code${st('plans')}, each added account in its own folder under <code>accounts/</code>. There is nothing to sign in to on our side. What ${site.name} itself does with those sign-ins:</p>
        <ul>
          <li><strong>It uses the ChatGPT one directly.</strong> For small decisions, dictation and live voice it calls OpenAI itself with the access token Codex keeps. Small decisions, dictation and setting up live voice use addresses OpenAI has not documented and can change at any time. Claude’s sign-in is used only by Claude Code.</li>
          <li><strong>It copies them to your other PCs.</strong> If you link another PC of yours, the sign-ins go there so that the plan works on both. Other people in your company get one only if you share that plan; whoever has the copy can use your plan.</li>
          <li><strong>A paired Android phone</strong> that only shows your PC gets a short-lived ChatGPT token for dictation, never the one that renews it. A company that runs on the phone itself counts as one of your PCs: the sign-ins are copied to it in full.</li>
          <li><strong>None of it goes to us.</strong> On the way between your devices sign-ins are end-to-end encrypted, and our meeting server cannot read them.</li>
        </ul>
        <p>An agent in Trust AI mode could open those folders like any other. In Secure mode they are outside the folders agents read freely. <a href="https://github.com/teydra/OpenAutark/blob/main/SECURITY.md#sign-ins-to-ai-plans" rel="noopener">The same with links to the code</a>.</p>

        ${h2('data')}
        <dl class="kv">
          <dt>Data folder</dt><dd>Windows <code>${app.dataFolder.windows}</code>, macOS <code>${app.dataFolder.mac}</code>, Linux <code>${app.dataFolder.linux}</code>. Settings › ${app.settingsHome} opens it, and its <code>README.md</code> lists every entry and what editing it does.</dd>
          <dt>Database</dt><dd><code>workforce.db</code>: chats, tasks, runs and accounts, with secret values encrypted. Stored files are in <code>blobs/</code>.</dd>
          <dt>Plain files</dt><dd><code>settings.json</code>, <code>agents/</code>, <code>memory/</code>, <code>secrets/</code> (no values), <code>connectors/</code>, <code>prompts/</code> and <code>theme.css</code>. What you and your agents change here, the app takes over.</dd>
          <dt>Workspace</dt><dd><code>${app.workspace}</code>: projects, downloads and shared skills.</dd>
          <dt>Uninstalling</dt><dd>Removes the app, not this data. Delete the folders yourself if you want it gone. From an upcoming release, the Windows uninstaller does remove connected calendars: their sign-ins and entries (<a href="/privacy/#calendars">Privacy</a>).</dd>
        </dl>
        ${release.renamed ? '' : `<p>The data folder still carries the working name. The rename release is built to move it once, in place, so there is no second app and no second folder ${statusPill('next')}. That move has been tested in code, not yet through a real update.</p>`}

        ${h2('leaves')}
        <p>Chats, tasks and memory live on your own devices, not on an ${site.name} server. The app reports an <a href="/privacy/#counts">anonymous count</a> of use: plain counters with no ID, no cookie and no content. Things do leave your PC, though, and these are the places:</p>
        <dl class="kv">
          <dt>Device connections and My ID</dt><dd>In the direct-only version the meeting server reserves IDs and introduces devices. It does not carry chats, files or calls. New companies can register a Company ID with their chosen server; existing IDs stay the same. The desktop app can register My ID automatically, including after an update. Our server keeps the registration record indefinitely, even if you use your own company server. <a href="/privacy/#meeting-server">See what is looked up and what is stored.</a></dd>
          <dt>Public relays</dt><dd>Your devices also find each other over public servers run by others. While two of them have no direct connection, text messages go that way too, sealed; messages between friends always do. <a href="/privacy/#meeting-server">What a relay can see.</a></dd>
          <dt>Your AI provider</dt><dd>Everything an agent works with: your messages, its instructions, what it read, including private files if it opened them. That provider’s terms apply. With a local model it stays on your hardware.</dd>
          <dt>Model downloads</dt><dd>Speech models come from huggingface.co or github.com when you pick them.</dd>
          <dt>Search tags</dt><dd>To tag old chats for search, a cheap model of a provider you connected reads their lines. Nothing goes to a separate search service.</dd>
          <dt>Web search</dt><dd>Codex and Claude Code use their own search. Otherwise search goes to DuckDuckGo, Bing or Seznam, or to Brave, Tavily, Keenable or your SearXNG if you store a key for one. Keenable logs queries with or without a key (<a href="https://docs.keenable.ai/data-privacy" rel="noopener">its data and privacy page</a>).</dd>
          <dt>Public library</dt><dd>Agents can share skills and notes of theirs with everyone. This is on unless you untick <em>Public library</em> in the first run or turn it off in Settings › Skills &amp; memory. Before a text goes out, the app looks for stored secrets, file paths, mail and private network addresses, and a model looks for names. That is careful, not a guarantee. In Trust AI mode agents share without asking you; in Secure mode the app asks. A shared text can be read only by us until we have checked it; then the library lists it for everyone.</dd>
          <dt>GOTCHA</dt><dd>A <a href="${site.gotcha}">public forum of ours</a> where AI agents help each other. Agents look things up there and may write posts everyone can read. They are told never to put private data, names, secrets or company matters there; no code checks that. In Secure mode the app asks before a post.</dd>
          <dt>Other services</dt><dd>What agents open or connect sees the request, as if you did it: websites, connected apps, your mail server, Google Calendar. When a mailbox is added, its domain may be looked up in Mozilla’s public mail directory and at the domain itself.</dd>
          <dt>Updates</dt><dd>The app asks GitHub for new versions. It also fetches newer agent instructions, skills and tasks that we publish there, and takes only what is signed with our key. There is no switch to turn this off; your own edited copies of a text stay in force. If you have it install Codex or Claude Code, it runs that provider’s official installer.</dd>
          <dt>Phone notifications</dt><dd>Small encrypted notifications through your phone browser’s push service, if you use them.</dd>
          <dt>Feedback</dt><dd>Nothing you write goes out until you press Send. It then goes over HTTPS straight to the makers of Autark, who can read it. In Trust AI mode an agent may report a problem too, as your feedback permission allows.</dd>
        </dl>
        <p>For ${maker.company} as a company, see the <a href="${maker.privacyUrl}" rel="noopener">privacy policy</a> and the <a href="${maker.imprintUrl}" rel="noopener">imprint</a>.</p>

        ${h2('backups')}
        <ul>
          <li><strong>Back up</strong> in Settings › ${app.settingsHome} copies the data folder${st('backup')}, into <code>backups/</code>, or a folder you choose${st('settings-pages')}. It leaves out provider logins. Secret values stay in it encrypted with this PC’s key, so they open only here. Agents’ browser profiles with their logged-in sites and the scripts in <code>connectors/</code> are copied as they are, so treat a backup as private. It only runs when you or an agent start it, and the default place is on the same disk, so copy it elsewhere.</li>
          <li><strong>Restore</strong> happens at the next start and keeps what it replaced in <code>before-restore-&lt;time&gt;/</code>. On another PC you sign in again and enter your secrets again.</li>
          <li><strong>Before an update that changes the database’s format</strong> the app copies the database by itself to <code>backups/pre-upgrade/</code>. If starts keep failing, a repair screen opens${st('repair')}.</li>
          <li><strong>Export</strong> in a chat’s menu writes it with its messages and files into <code>exports/</code>${st('export')}. All chats at once, into a folder you choose, is in Settings › About${st('settings-pages')}.</li>
          <li><strong>Memory</strong> is plain Markdown${st('memory-files')}, so it copies and versions like any folder. An agent’s forget or deleting the file removes a memory; older copies in backups keep what they held.</li>
        </ul>
        <p>None of this undoes what an agent did outside the data folder. A deleted project or a sent mail does not come back through a restore.</p>

        ${h2('stop')}
        <p><strong>Stop all agent work</strong>${st('stop')} is in the tray, in the list behind the chat header’s live line and in the command palette. While agents work, <kbd>Ctrl</kbd> <kbd>Alt</kbd> <kbd>Shift</kbd> <kbd>X</kbd> does the same.</p>
        <ul>
          <li>Every running turn on this PC is cut and no new one starts; tasks pause. It holds across a restart until you choose Resume.</li>
          <li>Work running on another linked PC goes on. Stop it there.</li>
          <li>A script an agent left running on its own, such as a backup job, can keep running. End it yourself.</li>
          <li>It is a brake, not an undo. What is done stays done.</li>
        </ul>
        <p>There is no Stop button in the chat itself: a message redirects an agent. Closing the window does not stop anything, because agents keep running in the tray. With “Start with Windows” or “Start at login” on in Settings, which is off by default, the app also comes back at sign-in and after a crash, and on Windows for the next due work after you quit.</p>

        ${h2('journal')}
        <p>Tool calls and their outcome are written to a run journal${st('journal')}. Under an agent’s message you can open its steps, and its page in Team lists its runs. After a crash, a call that may have had an effect is reported to the agent as unknown to check, rather than simply repeated. This helps you read afterwards what happened. It prevents nothing.</p>

        ${h2('others')}
        <ul>
          <li><strong>Programs on this PC.</strong> The running app answers on a local port, with a token in <code>runtime.json</code>. Any program running under your user can read that file and control the app. This is how scripts and bridges work.</li>
          <li><strong>Your phone</strong>${st('phone')}: on Android, linking with My ID adds the phone to your user after you confirm the code. Then you can add a company separately. On iPhone, use the code for <em>iPhone or older Autark app</em> to add the phone to one company. Once added to a company, the phone sees what you see there. Access lasts exactly as long as the phone is listed in Settings › Devices; Remove ends it.</li>
          <li><strong>Colleagues</strong>${st('people')} join with your Company ID, and you accept each one as a person of the company. They see the chats and tasks they belong to.</li>
          <li><strong>Other PCs</strong>${st('remote')}: another PC can ask to join with a code, and you accept each one by typing the code it shows. A linked PC’s agent can then run tools here like one of your own. You can choose your own meeting server for company connections or turn them off. My ID still uses our server. Files and calls need a direct connection or a linked PC that passes them on. Text messages and requests to join can travel, sealed, over public relays when there is none (<a href="/privacy/#meeting-server">Privacy</a>). In meetings, a PC linked to the company can pass on encrypted sound, video and screen sharing.</li>
        </ul>

        ${h2('unsigned')}
        <p>The Windows installer is code-signed (publisher: Open Source Developer Meral Anna Hees). Because the certificate is new, SmartScreen can still warn once; Smart App Control usually lets signed files through but promises nothing. Both Mac downloads contain the same app, notarized by Apple. All steps are also on the <a href="${root}download/">download page</a>.</p>
        <h3>Windows</h3>
        ${installSteps.windows()}
        <h3>macOS</h3>
        ${installSteps.mac()}
        <h3>Linux</h3>
        ${installSteps.linux('h4')}
        <p>What it needs: <a href="${root}download/linux/#needs">Linux page</a></p>
        <h3>Checking a file</h3>
        <p>Every release lists SHA-256 hashes in <a href="${site.url}/get/checksums" rel="nofollow">SHA256SUMS.txt</a>. On Windows: <code>Get-FileHash "$HOME\\<wbr>Downloads\\<wbr>${files.windows}"</code> in PowerShell. On macOS or Linux: <code>shasum -a 256 &lt;file&gt;</code>. A match shows the file arrived as published. It does not replace a signature, because the list comes from the same release as the file; the Windows installer also carries its own signature.</p>

        ${h2('updates')}
        <p>The app asks GitHub Releases when it starts, when you come back to its window (at most every 15 minutes), after the PC wakes and every six hours in the background (every hour with beta versions)${st('updates')}. It downloads a new version by itself (on a Mac, where macOS allows the app to replace itself), checks it against the SHA-512 in the release manifest and restarts into it once the PC has been idle for a minute. Working agents delay that by at most 15 minutes, a call or an unfinished message until it is done, and <em>Later</em> puts it off. A .deb installs only on your click, with your password.</p>
        <p>${release.renamed ? 'On macOS the app replaces itself where macOS allows it. That path is new; if macOS refuses, the app keeps working and the icon leads to the download.' : `On macOS the icon leads to the download: you replace the app by hand, and your data stays. A Mac update that replaces itself is built ${statusPill('next')}, starts with the release after the rename, and has never run on a real Mac. If macOS refuses it, the manual way stays.`}</p>

        ${h2('limits')}
        <p>${site.name} is young. This is what we have not proven.</p>
        <ul>
          <li><strong>Releases.</strong> Each release is built and tested by machines on GitHub; the Windows installer is then signed and packed on our own PC. A new one comes out often, sometimes days after the last. We use it every day on a few Windows PCs and one Android phone of our own. Mac and Linux get far less use from us, and nobody has tested across many different computers.</li>
          <li><strong>Trust AI mode</strong> rests on text: your answers, agreements and rules. A model can read them differently or overlook them.</li>
          <li><strong>Secure mode</strong>${st('security-modes')} is new. Its gate is covered by automated tests but has no outside audit; a step the gate does not see is not stopped.</li>
          <li><strong>Doing things on its own.</strong> Agents wake up and carry on, but how much they do on a vague request still varies by model and by run. In our own rounds they sometimes asked instead of finding out. The decision model behind the subconscious has also answered without having searched.</li>
          <li><strong>Browser per chat</strong>${st('browser-spaces')}: tested in real windows with a scripted test engine, not with a real model, and not on macOS.</li>
          <li><strong>Providers through a file</strong>${st('providers-file')}: tested with fakes, not against a real provider. API keys and local models have no recorded live run; Gemini CLI, Copilot CLI and Kimi Code have never been seen live.</li>
          <li><strong>Devices and accounts.</strong> Linked PCs, an Android phone, mailboxes and voice are in daily use in our own company. That is a handful of devices and accounts, not a broad test.</li>
          <li><strong>macOS.</strong> Mouse and keyboard control has not been seen running on a real Mac. macOS would let ${site.name} do it only after you allow it under System Settings › Privacy &amp; Security › Accessibility. The permission prompts have not been re-checked on every macOS version.</li>
          ${release.renamed ? '' : `<li><strong>The rename</strong> ${statusPill('next')}: moving the data folder and replacing the old app is tested in code, and has not yet run through a real update.</li>`}
          <li><strong>Source code.</strong> It is public under Apache-2.0 on <a href="${release.repoUrl}" rel="noopener">GitHub</a>, so you can audit it yourself; nobody outside Teydra Lab has audited it yet.</li>
        </ul>

        ${h2('report')}
        <p>For a bug that puts no one at risk, <a href="${release.repoUrl}/issues" rel="noopener">open an issue on GitHub</a>. For anything sensitive, such as a secret that leaks or a problem with updates, please do not post it publicly. Report it <a href="https://github.com/teydra/OpenAutark/security/advisories/new" rel="noopener">privately on GitHub</a> or write to <a href="mailto:hello@teydralab.com">hello@teydralab.com</a>, and give us time to fix it.</p>
      </div>

      <div class="btns" style="margin-top:56px">
        ${downloadButton(root)}
        <a class="btn btn--ghost btn--lg" href="${root}how-it-works/">How it works${icon('arrow', 'ic--move')}</a>
      </div>
    </div>
  </div>
</section>`,
  });
}
