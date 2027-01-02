// Owns: the steps a person actually sees when installing, per platform. One source for /access/,
// /download/ and the /download/<platform>/ pages.
// Never: links to other pages or layout; names come from config.mjs, so they follow a rename.
// Written from what macOS, Windows (signed, new certificate) and Android show for downloads; there is no Mac here to
// re-check the wording on (README.md, "Beim Release"). Android's words stand in androidDialogs.
import { maker, release, site, stores, IPHONE_COMPANY_ID } from '../config.mjs';

const { files, app, macDownload } = release;
const quarantine = `xattr -dr com.apple.quarantine "/Applications/${app.macBundle}"`;

/** The one-line Linux install (scripts/install-linux.sh in the app's repository). */
const linuxInstallLine = 'wget -qO- https://raw.githubusercontent.com/teydra/OpenAutark/main/scripts/install-linux.sh | bash';

// A word the person has to find on their own screen: the English label, then the German one. translate="no" keeps a
// browser's page translation from inventing other words for it.
const ui = (en, de) => `<strong class="ui-label" translate="no">${en}${de ? ` / <span lang="de">${de}</span>` : ''}</strong>`;

/** Every word a person has to find in a dialog on an Android phone: [English, German]. Chrome shows `keep` and `downloads`,
 *  Android `settings`, `allow`, `install`, `update` and `open`, Google's check `scan`, Samsung `samsungBlocked`. The German
 *  Android words are from its source (24.12.2026). Change a word here and every step on the site follows. */
export const androidDialogs = {
  keep: ['Download anyway', 'Trotzdem herunterladen'],
  downloads: ['Downloads', 'Downloads'],
  settings: ['Settings', 'Einstellungen'],
  allow: ['Allow from this source', 'Dieser Quelle vertrauen'],
  scan: ['Scan app', 'App scannen'],
  install: ['Install', 'Installieren'],
  update: ['Update', 'Aktualisieren'],
  open: ['Open', 'Öffnen'],
  samsungBlocked: ['', 'Unbekannte App gesperrt'], // read on a German Samsung; its English words nobody here has seen yet
};
const tap = (word) => {
  const [en, de] = androidDialogs[word];
  return en ? ui(en, de === en ? '' : de) : `<strong class="ui-label" translate="no" lang="de">${de}</strong>`;
};

// The direct download, in the order the dialogs come. `button` is what the page's own button says.
const androidFile = (button, file) => `
      <li><strong>Tap “${button}”.</strong> If Chrome asks whether to keep <code>${file}</code>, check the name and tap ${tap('keep')}.</li>
      <li><strong>Open the file.</strong> When the download finishes, tap ${tap('open')}.<br><span class="step-aside">Message gone? In Chrome tap ⋮, then ${tap('downloads')}, then <code>${file}</code>.</span></li>
      <li><strong>Allow it, only the first time.</strong> If Android asks whether your browser may install apps, tap ${tap('settings')}, switch on ${tap('allow')} and go back.</li>`;
// The first start, two ways in. The labels are the app's own: its first screen offers "New company" and "Connect with My ID".
const androidAlone = `
      <li><strong>No computer? Start on the phone.</strong> Tap ${tap('open')}, then ${ui('New company')}. Create your user, name the company, then tap ${ui('Continue')} and ${ui('Start')}. The phone downloads about 45 MB, then you connect your AI. Your company lives only on this phone.</li>`;
const androidLink = (title) => `
      <li><strong>${title}</strong> On the first screen, tap ${ui('Connect with My ID')}. On your computer, open My ID in the profile menu. Tap ${ui('Scan')} on the phone and scan the QR code, or enter the nine digits on the phone. On the computer, enter the two digits shown on the phone. Then choose your company under ${ui('On your other devices')} and tap ${ui('Add to this device')}.</li>`;
// Rarer cases, folded away: an older PC, or a company that belongs to somebody else.
const androidLinkHelp = `
    <details class="more-ways">
      <summary>The phone shows <em>Enter ID</em>, or you join someone else’s company?</summary>
      <p><strong>Phone shows <em>Enter ID</em>?</strong> Update both apps first. Older versions that require the meeting server to carry a request cannot link with the direct-only service. <strong>On compatible versions,</strong> use the code shown under <em>iPhone or older Autark app</em> in the PC's My ID menu if that option appears. Otherwise use the My ID from the PC's profile menu (before version 0.3.77: <em>Settings › Devices</em>). Scan that code in the phone app, or enter its nine digits and tap <em>Connect</em>. Back on the computer, open <em>Settings › Devices</em>, type the full code shown on the phone and choose <em>Accept</em>.</p>
      <p><strong>Someone else’s company?</strong> Enter its <em>Company ID</em> instead, choose or create your account and ask them to type the code your phone shows.</p>
    </details>`;
// Samsung's Auto Blocker refuses every app that is not from a store, and its later updates. Samsung's own help says: if the app
// is safe, switch it off for a moment and try again (samsung.com, uk and de, read 25.12.2026). Google Play Protect is another
// check, and nothing here ever asks to switch that one off.
const androidSamsung = (play) => `
      <p>${play ? 'On a Samsung phone, <em>Auto Blocker</em> can stop the direct download. Use the Google Play button above instead. If you still want the direct download, Samsung’s own advice is' : 'That is Samsung’s <em>Auto Blocker</em>. It stops apps that do not come from Google Play or the Galaxy Store. Samsung’s own advice'}: if you are sure the app is safe, switch Auto Blocker off for a moment and try again. The choice is yours.</p>
      <ol>
        <li><strong>Switch Auto Blocker off.</strong> Open <em>Settings › Security and privacy › Auto Blocker</em> (<em>Einstellungen › Sicherheit und Datenschutz › Automatische Sperre</em>).</li>
        <li><strong>Install ${app.name}.</strong> Open the downloaded file again and follow the steps above.</li>
        <li><strong>Switch Auto Blocker on again.</strong> ${app.name} keeps working. Only an update${play ? ' of the direct download' : ''} needs these steps once more.</li>
      </ol>`;

/** What the iPhone app cannot do yet at joining; empty once IPHONE_COMPANY_ID (config.mjs) is true. Plain text: the FAQ escapes it. */
export const iphoneCodeNote = IPHONE_COMPANY_ID ? '' : 'On an iPhone, use the code for iPhone or older apps (called My ID on older PCs). Joining with a Company ID does not work there yet.';

export const installSteps = {
  windows: () => `
    <ol>
      <li><strong>Download</strong> <code>${files.windows}</code>. The installer is code-signed (publisher: Open Source Developer Meral Anna Hees). Because the certificate is new, Edge may say that the file “isn’t commonly downloaded” and show no button. To keep it, point at the file in Edge’s download list, open the three dots beside it and choose <em>“Keep”</em>, then <em>“Show more”</em> and <em>“Keep anyway”</em>. To see who signed it before you start it, right-click the file and choose <em>“Properties”</em>, then <em>“Digital Signatures”</em>.</li>
      <li><strong>Start it.</strong> SmartScreen may show a blue box, “Windows protected your PC”, once, while the new certificate builds a reputation. Choose <em>“More info”</em>, the small link under the text: only then do the publisher and the button to go on appear. Choose <em>“Run anyway”</em> only if the publisher line contains <strong>Open Source Developer Meral Anna Hees</strong>. Otherwise choose <em>“Don’t run”</em> and <a href="https://teydralab.com/kontakt">contact us</a>.</li>
      <li><strong>Install.</strong> Keep “only for me”: the install itself needs no admin rights. Pick a folder or keep the suggested one. A desktop shortcut is created.</li>
      <li><strong>One optional Windows prompt.</strong> At the end of the install or when ${app.name} first starts, Windows asks for administrator permission for ${app.name}’s desktop helper; the prompt may say “Windows PowerShell”. The helper lets agents also work on Windows permission prompts and the lock screen. You can say <em>No</em>; agents can still operate the screen of your signed-in desktop.</li>
    </ol>
    <p><strong>If Windows blocks installation:</strong> stop and contact us. Smart App Control usually lets signed files through, but that is no promise. Do not turn off Smart App Control or other Windows protection to install this build. Organisation-managed PCs may require your IT administrator.</p>`,
  mac: () => `
    <ol>
      <li><strong>Download</strong> the ${macDownload.label} and open it. Drag the app into <em>Applications</em>${release.renamed ? '' : `. It appears as <em>${app.name}</em>, the working name, until the rename release`}.${macDownload.file === files.macZip ? '' : ' Eject the DMG and open the app from <em>Applications</em>, not from the DMG window. If you chose the ZIP instead, open it and drag the app into <em>Applications</em> the same way.'}</li>
      <li><strong>Open the app</strong> from Applications. If macOS blocks it, stop and contact us rather than disabling security checks.</li>
    </ol>
    <p>The DMG and ZIP contain the same app, notarized by Apple. If macOS blocks it, stop and contact us.</p>`,
  // Ubuntu and Mint first with the .deb (0.3.44 by mouse on an Ubuntu 24.04 VM, 10.12.2026; Mint 22.2 with 0.3.37), then the AppImage.
  // The App Center line about a stuck "Installing" is from that run: automatic updates held the package lock.
  // Mouse first, the terminal closed. Labels: Linux Mint Cinnamon read from a German system; Ubuntu/Fedora (GNOME Files)
  // and KDE read from their translation files, not tried on a desktop. Keep inline elements away from sentence starts and
  // word joins: page translation glued "Close" and "Properties" together.
  linux: (h = 'h3') => `
    <${h}>Ubuntu and Linux Mint: the .deb</${h}>
    <ol>
      <li>Download the .deb file. Then open this folder: ${ui('Downloads')}</li>
      <li>Double-click this file: ${ui(files.linuxDeb)}</li>
      <li>Install it. Type your password when asked.<br><strong>Ubuntu:</strong> In App Center, click ${ui('Install', 'Installieren')} and confirm with ${ui('Install', 'Installieren')}. App Center says ${ui('Potentially unsafe', 'Möglicherweise unsicher')} about any package that is not from its own store, also about this one.<br><strong>Linux Mint:</strong> Click ${ui('Install Package', 'Paket installieren')}</li>
      <li>Open your apps and click ${app.name}.<br><strong>Ubuntu:</strong> ${ui('Show Apps', 'Anwendungen anzeigen')}<br><strong>Linux Mint:</strong> ${ui('Menu', 'Menü')}</li>
    </ol>
    <p><strong>Ubuntu still says “Installing” after a few minutes?</strong> Click ${ui('Cancel', 'Abbrechen')}, then click ${ui('Install', 'Installieren')} again.</p>
    <${h}>Fedora, KDE and other Linux: the AppImage</${h}>
    <ol>
      <li>Download the AppImage. Then open this folder: ${ui('Downloads')}</li>
      <li>Right-click this file: ${ui(files.linux)}<br>Then choose: ${ui('Properties', 'Eigenschaften')}</li>
      <li>Allow the file to run.<br><strong>Linux Mint:</strong> Open the tab ${ui('Permissions', 'Zugriffsrechte')}<br>Then tick the box ${ui('Allow executing file as program', 'Der Datei erlauben sie als Programm auszuführen')}<br><strong>Ubuntu or Fedora:</strong> Turn on the switch ${ui('Executable as Program', 'Als Programm ausführbar')}<br><span class="step-aside">KDE: Open the tab ${ui('Permissions', 'Berechtigungen')} and tick ${ui('Allow executing file as program', 'Die Ausführung als Programm erlauben')}</span></li>
      <li>Close the window. Then double-click the file.</li>
    </ol>
    <p><strong>Nothing happens?</strong> Check that the box or switch from step 3 is on. Then double-click the file again.</p>
    <p>Still nothing? <a href="${maker.contactUrl}">Get help with ${app.name} on Linux</a>. Tell us which Linux version you use.</p>
    <details class="more-ways">
      <summary>Other ways to install</summary>
      <p><strong>Use a terminal.</strong> Open a terminal, paste this line and press Enter. On Ubuntu, Debian and Mint it downloads the ${app.name} .deb, checks it and installs it; on other Linux it downloads the AppImage, checks it, adds it to your app menu and starts it. It asks for your password once: to install the package, or for the AppImage to add a missing system package and, on Ubuntu 24.04 and newer, to set up the browser sandbox.</p>
      <p><code>${linuxInstallLine}</code></p>
      <p><button class="btn btn--sm btn--ghost" type="button" data-copy="${linuxInstallLine}">Copy</button></p>
    </details>`,
  // `button`: the words on the page's download button. `play`: the app is in Google Play, whose way comes first then.
  android: (button, play = false) => {
    const file = `${androidFile(button, files.android)}
      <li><strong>Install.</strong> Tap ${tap('install')}, or ${tap('update')} if ${app.name} is already on the phone: your chats stay. If asked, tap ${tap('scan')} and wait for the result. Keep Google Play Protect on. If it blocks the app, stop.</li>`;
    return play ? `
    <ol>
      <li><strong>Install the app.</strong> In Google Play tap ${tap('install')}, then ${tap('open')}</li>${androidLink('Link your Android phone.')}
    </ol>${androidLinkHelp}
    <details class="more-ways">
      <summary>The steps for the direct download, without Google Play</summary>
      <ol>${file}${androidAlone}
      </ol>
      ${androidSamsung(play)}
    </details>` : `
    <ol>${file}${androidAlone}${androidLink('Autark on a computer? Link the phone instead.')}
    </ol>${androidLinkHelp}
    <details class="more-ways">
      <summary>A Samsung phone blocks the app? (German: ${tap('samsungBlocked')})</summary>
      ${androidSamsung(play)}
    </details>`;
  },
  iphone: () => `
    <ol>
      <li><strong>Install the app</strong> from the <a href="${stores.apple}" rel="noopener">App Store</a> on the iPhone and open it.</li>
      <li><strong>Connect to your company.</strong> On a PC where you’re already signed in, open the <em>profile menu</em>: <em>My ID</em> is the small QR code beside your name (before version 0.3.77: <em>Settings → Devices</em>). If you see <em>iPhone or older Autark app</em> in the My ID menu on the PC, choose it first and use the code shown there. On the iPhone, tap <em>Scan QR code</em> to scan that code in the app, or tap <em>Enter a code instead</em>, type its 9 digits and tap <em>Connect</em>.${iphoneCodeNote && ` ${iphoneCodeNote}`}</li>
      <li><strong>Back on the PC,</strong> open <em>Settings → Devices</em>, type the full code shown on the iPhone and choose <em>Accept</em>. The connection is encrypted end to end. In the direct-only version the meeting server helps devices find each other but cannot carry their traffic.</li>
      <li><strong>Turn notifications on</strong> when iOS asks. For now they arrive only while the app is open.</li>
    </ol>
    <p><strong>What an iPhone cannot do:</strong> agents cannot use other iPhone apps for you. iOS offers no way for any third-party app to read the screen or tap. Chats, tasks and the microphone work, and notifications while the app is open. Voice calls don’t work in the iPhone app yet; they come with a later version.</p>`,
};
