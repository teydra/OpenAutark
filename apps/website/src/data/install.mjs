// Owns: the steps a person actually sees when installing, per platform. One source for /access/,
// /download/ and the /download/<platform>/ pages.
// Never: links to other pages or layout; names come from config.mjs, so they follow a rename.
// Written from what macOS, Windows (signed, new certificate) and Android show for downloads; there is no Mac and no
// Android phone here to re-check the wording on (README.md, "Beim Release").
import { appUrl, release, site } from '../config.mjs';

const { files, app, macDownload } = release;
const quarantine = `xattr -dr com.apple.quarantine "/Applications/${app.macBundle}"`;

export const installSteps = {
  windows: () => `
    <ol>
      <li><strong>Download</strong> <code>${files.windows}</code>. The installer is code-signed (publisher: Open Source Developer Meral Anna Hees). Because the certificate is new, your browser may still warn that the file is not commonly downloaded. Verify the file before deciding whether to continue.</li>
      <li><strong>Start it.</strong> SmartScreen may show a blue box, “Windows protected your PC”, once, while the new certificate builds a reputation. Choose <em>“More info”</em>. Choose <em>“Run anyway”</em> only if the publisher line contains <strong>Open Source Developer Meral Anna Hees</strong>. Otherwise choose <em>“Don’t run”</em> and <a href="https://teydralab.com/kontakt">contact us</a>.</li>
      <li><strong>Install.</strong> Keep “only for me”: the install itself needs no admin rights. Pick a folder or keep the suggested one. A desktop shortcut is created.</li>
      <li><strong>One optional Windows prompt.</strong> At the end of the install or when ${app.name} first starts, Windows asks for administrator permission for ${app.name}’s desktop helper; the prompt may say “Windows PowerShell”. The helper lets agents operate the screen. You can say <em>No</em>; without it, agents cannot operate the screen.</li>
    </ol>
    <p><strong>If Windows blocks installation:</strong> stop and contact us. Smart App Control usually lets signed files through, but that is no promise. Do not turn off Smart App Control or other Windows protection to install this build. Organisation-managed PCs may require your IT administrator.</p>`,
  mac: () => `
    <ol>
      <li><strong>Download</strong> the ${macDownload.label} and open it. Drag the app into <em>Applications</em>${release.renamed ? '' : `. It appears as <em>${app.name}</em>, the working name, until the rename release`}.${macDownload.file === files.macZip ? '' : ' Eject the DMG and open the app from <em>Applications</em>, not from the DMG window. If you chose the ZIP instead, open it and drag the app into <em>Applications</em> the same way.'}</li>
      <li><strong>Open the app</strong> from Applications. If macOS blocks it, stop and contact us rather than disabling security checks.</li>
    </ol>
    <p>The DMG is notarized by Apple. The ZIP is ad-hoc signed and not notarized; macOS may warn when opening it. The two downloads are different builds.</p>`,
  linux: ({ glibc = false } = {}) => `
    <ol>
      <li><strong>Download</strong> <code>${files.linux}</code> and make it executable: <code>chmod +x ${files.linux}</code>.</li>
      <li><strong>Run it.</strong> Needs libnss3 and libasound2 (Ubuntu 24.04: <code>sudo apt install libnss3 libasound2t64</code>), no libfuse2 needed.${glibc ? ' glibc 2.32 or newer.' : ''} It also needs a working Chromium sandbox and a running system keyring. Without a keyring, secrets cannot be stored; there is no plain-text fallback.</li>
    </ol>`,
  android: () => `
    <ol>
      <li><strong>Download</strong> <code>${files.android}</code> on the phone. Chrome warns that the file might be harmful, as it does for every APK from outside the Play Store: tap <em>Download anyway</em>. Android may recommend a scan: tap <em>Scan app</em>, wait about a minute, then tap <em>Install</em>.</li>
      <li><strong>Open it.</strong> The first time, Android asks to allow installs from your browser: choose <em>Settings</em>, turn on <em>Allow from this source</em>, go back and choose <em>Install</em>. Missed the <em>Open</em> button? Open the file from <em>Chrome › Downloads</em>.</li>
      <li><strong>Connect it to your company.</strong> Open ${site.name} on the phone, choose <em>Enter a code</em> and type your <em>My ID</em> (on any of your devices: Settings → Devices), or scan the QR code shown there. Both screens show the same 4 digits. Choose <em>Accept</em> on that device.</li>
      <li><strong>Done.</strong> The phone now belongs to your company, not to one device: the same chats, tasks and notifications as on every device of the company. Read on one device, read everywhere.</li>
    </ol>
    <p><strong>Updates come inside the app:</strong> a line at the top says when a new version exists. <em>Update</em> downloads it with its progress, checks it against the published SHA-256 and hands it to Android; the first time Android asks you to allow installs from ${site.name}, then you confirm the update. A later update may also install by itself, without a dialog, while the app is idle (Android 12 or newer; Android can still ask).</p>
    <p><strong>Phone control</strong> is not part of this download. Developers can install the full version with adb (<code>/get/android-full</code>). Existing full installations keep updating from inside the app.</p>
    <p><strong>The app you download here is the Lite version:</strong> chats, tasks, notifications, voice, calls, the microphone and the camera, without the accessibility service that phone control needs. It has the same package as the full version, so installing it over a full installation removes phone control.</p>`,
  iphone: () => `
    <ol>
      <li><strong>Open <a href="${appUrl}/">${appUrl.replace(/^https?:\/\//, '')}/</a> in Safari</strong> on the iPhone. The web app needs neither the App Store nor an Apple account.</li>
      <li><strong>Tap <em>Share</em>, then <em>Add to Home Screen</em>.</strong> Open ${site.name} from the Home Screen: the pairing and notifications live there, Safari keeps separate storage.</li>
      <li><strong>Enter a code: your My ID.</strong> On any of your devices: Settings → Devices shows your My ID with its QR code. Scanning the QR code with the Camera shows the same code to copy.</li>
      <li><strong>Compare the 4 digits</strong> both screens show and <strong>accept on that device</strong>. From then on the iPhone shows your company’s own screens, in any network, end to end encrypted through the meeting server.</li>
      <li><strong>Turn notifications on</strong> in Settings → Devices on the iPhone (iOS asks once).</li>
    </ol>
    <h3 id="iphone-versions">Safari web app and App Store app</h3>
    <p>The Safari web app supports chats, tasks and notifications and can use your microphone if you allow it. The first native iPhone App Store release does not offer Autark dictation (including Quick Dictation, dictation in text fields and feedback) or Autark voice conversations. This does not change dictation on the iPhone’s system keyboard.</p>`,
};
