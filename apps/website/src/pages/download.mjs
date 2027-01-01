// Owns: the download overview at /download/ (PC first, then phone) and, through `subpages`, the
// per-platform pages at /download/<id>/ (src/platform.mjs).
// Never: install wording (data/install.mjs) or file names (config.mjs).
import { site, release, downloads, platforms, maker, stores, iphoneStoreNote } from '../config.mjs';
import { page, pageHero, esc, downloadButton, platformRows, countNotice, releaseLineOr } from '../layout.mjs';
import { icon } from '../icons.mjs';
import { platformPages } from '../platform.mjs';

export const subpages = platformPages;

export default function downloadPage(rel) {
  const W = rel.windows;
  const mac = platforms.find((p) => p.id === 'mac');
  const macZip = mac.file === mac.alt.file ? [] : [{ ...mac, id: 'macZip', os: 'macOS (ZIP)', file: mac.alt.file }];
  const checksummed = [...platforms.filter((p) => p.file).flatMap((p) => (p.id === 'mac' ? [p, ...macZip] : p.id === 'linux' ? [{ ...p, id: 'linuxDeb', os: 'Linux (.deb)', file: release.files.linuxDeb }, { ...p, os: 'Linux (AppImage)' }] : [p]))];
  const { files, app } = release;
  const stable = downloads.map((d) => ({ ...d, url: `${site.url}/${d.path}` }));
  const short = {
    windows: `Code-signed. Windows may show a blue box once: choose <em>“More info”</em>, check that the publisher is <strong>Open Source Developer Meral Anna Hees</strong>, and only then choose <em>“Run anyway”</em>. Otherwise choose <em>“Don’t run”</em>. The install needs no admin rights; Windows then asks for one optional permission that lets agents also work on the lock screen and Windows prompts. You can say <em>No</em>.`,
    mac: `Apple notarized the app in both the DMG and the ZIP.`,
    linux: `A <em>.deb</em> for Ubuntu and Linux Mint, an AppImage for other Linux. Both open without a terminal.`,
    android: stores.play ? `Get it from Google Play or this website. Connect to your computer with your My ID. The app from this website also works without a computer.` : `Each step is shown. Run your company on the phone itself, or connect it to your computer.`,
    iphone: `Install the app from the <a href="${stores.apple}" rel="noopener">App Store</a>, then connect it to your company using the code for <em>iPhone or older Autark app</em> in the PC’s My ID menu.${iphoneStoreNote && ` ${iphoneStoreNote}`}`,
  };

  return page({
    slug: 'download',
    rel,
    title: `Download ${site.name}`,
    description: `Download ${site.name} for Windows, macOS or Linux (${releaseLineOr(rel)}) and the Android app, free and without an account; the iPhone app is in the App Store. One page per platform with the install steps, plus requirements, checksums and permanent links.`,
    ld: [{
      '@type': 'ItemList', name: `${site.name} downloads`, numberOfItems: platforms.length,
      itemListElement: platforms.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: `${site.name} for ${p.os}`, url: `${site.url}/download/${p.id}/` })),
    }],
    body: (root) => `
${pageHero({
  root, crumb: 'Download',
  title: `Get <em>${site.name}.</em>`,
  lead: `Free for Windows, macOS and Linux, with an Android app and an iPhone app. No account, no subscription from us. In Trust AI mode agents get full access to the PC you install it on; in Secure mode the app asks first. Please read <a href="${root}access/">what that means</a>.`,
  actions: `${downloadButton(root, { auto: true })}<a class="btn btn--ghost btn--lg" href="#platforms">Every device${icon('arrowDown', 'ic--move')}</a>`,
})}
<section class="section section--tight" id="platforms">
  <div class="wrap">
    ${platformRows(root)}
    <p class="small muted" style="margin-top:22px">Every link here always points to the newest public release. <a href="${site.url}/download/" rel="noopener">All downloads</a> · <a href="${root}changelog/">Changelog</a>${countNotice(root) ? ` · ${countNotice(root)}` : ''} · Using Autark: <a href="${root}terms/">Terms</a> and <a href="${root}privacy/">Privacy</a></p>
  </div>
</section>

<section class="section section--line" id="install">
  <div class="wrap layout-doc">
    <nav class="toc" aria-label="On this page"><b>On this page</b><a href="#needs">What you need</a><a href="#steps">Install</a><a href="#first">First start</a><a href="#verify">Check the file</a><a href="#updates">Updates</a><a href="#links">Permanent links</a><a href="#remove">Uninstall</a></nav>
    <div class="prose">
      <h2 id="needs">What you need</h2>
      <ul>
        <li><strong>A computer with Windows 10 or 11 (x64), macOS (Apple silicon or Intel), or Linux x64.</strong> ${site.name} is built and tested against an ordinary 8 GB RAM laptop; the heavy AI work happens at your AI provider unless you choose a local model. Your phone joins a company on your computer, or an Android phone runs one by itself.</li>
        <li><strong>At least one AI.</strong> A paid ChatGPT plan (Plus or higher, used through OpenAI Codex; Free and Go may work, we have not tested them), a paid Claude plan (used through Claude Code), an API key, or a local model server (Ollama, LM Studio, llama.cpp, vLLM). Claude Free cannot run agents.</li>
        <li><strong>An internet connection</strong> for your AI provider, for updates and for the local search model, which is downloaded the first time it is needed (about 135 MB).</li>
      </ul>

      <h2 id="steps">Install</h2>
      <p>The Windows installer is code-signed, and the Mac app is notarized by Apple. Each system may still ask once. Each platform page shows exactly what you will see.</p>
      <table>
        <tbody>${platforms.map((p) => `<tr><td><a href="${root}download/${p.id}/">${p.os}</a></td><td>${short[p.id]}</td></tr>`).join('')}</tbody>
      </table>

      <h2 id="first">The first start</h2>
      <ol>
        <li><strong>Connect one AI.</strong> Sign in through the official tool of your provider; the app can install Codex or Claude Code for you. Each added account lives in its own folder.</li>
        <li><strong>Type your name and company,</strong> and press Start.</li>
        <li><strong>Choose a mode and answer the first questions.</strong> Trust AI or Secure, then your manager asks a few questions, among them whether to set up this PC itself.</li>
      </ol>
      <div class="callout">${icon('bolt')}<div><strong>You choose the mode on the first start.</strong> In Trust AI mode agents have full access from the first moment and your words steer them; in Secure mode the app asks you before every command. <a href="${root}access/">What that means</a></div></div>

      <h2 id="verify">Check the file</h2>
${rel.sums && Object.keys(rel.sums).length ? `      <table>
        <thead><tr><th>File</th><th>Version</th><th>SHA-256</th></tr></thead>
        <tbody>${checksummed.filter((p) => rel.sums[p.file]).map((p) => `<tr><td>${p.os}<br><span class="small muted"><code>${esc(p.file)}</code></span></td><td>${esc(rel[p.id]?.version || 'latest')}${p.versionLabel ? ` (${esc(p.versionLabel)})` : ''}</td><td><code class="plat-hash">${esc(rel.sums[p.file])}</code></td></tr>`).join('')}</tbody>
      </table>
` : ''}      <p>Every release publishes <a href="${site.url}/get/checksums" rel="nofollow">SHA256SUMS.txt</a> with the SHA-256 hash of each file. In PowerShell, for a file in your Downloads folder:</p>
      <p><code>Get-FileHash "$HOME\\<wbr>Downloads\\<wbr>${files.windows}" -Algorithm SHA256</code> <button class="btn btn--sm btn--ghost" type="button" data-copy="Get-FileHash &quot;$HOME\\Downloads\\${files.windows}&quot; -Algorithm SHA256" style="margin-left:8px;vertical-align:middle">Copy</button></p>
      <p>The hash must match the line for <code>${files.windows}</code> in SHA256SUMS.txt. On macOS use <code>shasum -a 256 &lt;file&gt;</code>, on Linux or Android <code>sha256sum &lt;file&gt;</code>. A match shows the file arrived as published. It does not replace a signature.</p>

      <h2 id="updates">Updates</h2>
      <p>${site.name} checks GitHub Releases every six hours and when you come back to it. A new version downloads by itself (on a Mac, where macOS allows the app to replace itself), is verified against the SHA-512 in the update manifest, and the app restarts to install it once the PC has been idle for a minute. One click on the small update icon does it at once. A .deb installs only on your click, with your password. Your agents, chats and settings stay where they are.</p>
      <p>On macOS the app replaces itself where macOS allows it, and otherwise the icon leads to the download. That path is new and has not run on a real Mac yet. The Android app from this website shows a line at the top when a new version exists: tap <em>Update</em> and confirm. Later updates may install by themselves while the app is idle (Android 12 or newer).${stores.play ? ' From Google Play, Google Play updates it.' : ''}</p>

      <h2 id="links">Permanent links</h2>
      <p>Use these addresses to link to ${site.name} from anywhere: in posts, docs or from the app itself. Each one opens the page for that platform here, even if the release channel moves; the file itself is on <a href="${site.url}/download/" rel="noopener">our download page</a>. The older <code>${site.url}/download/windows</code>, <code>/mac</code> and <code>/linux</code> addresses keep working and open the platform pages.</p>
      <table>
        <thead><tr><th>File</th><th>Permanent link</th></tr></thead>
        <tbody>${stable.map((d) => `<tr><td>${d.os}<br><span class="small muted">${esc(d.detail)}</span></td><td><code>${d.url}</code> <button class="btn btn--sm btn--ghost" type="button" data-copy="${d.url}" style="margin-left:6px">Copy</button></td></tr>`).join('')}</tbody>
      </table>

      <h2 id="remove">Uninstall</h2>
      <p>On Windows open <em>Settings → Apps → Installed apps</em>, find <em>${app.name}</em> and choose <em>Uninstall</em>. On macOS drag the app to the Trash. On Linux, if you installed the .deb, run <code>sudo apt remove autark</code>. If you use the AppImage, delete it (after the one-line install: <code>~/Applications/Autark.AppImage</code> and <code>~/.local/share/applications/autark.desktop</code>). On Android uninstall the app like any other. Your data stays until you delete the folders yourself: <a href="${root}access/#data">where they are</a>. From an upcoming release, the Windows uninstaller does remove your connected calendars (their sign-ins and entries); on macOS and Linux remove them in Settings › Calendar before you delete the app (<a href="${root}privacy/#calendars">calendars and privacy</a>). If you want to keep your company on another PC, use <em>Back up</em> in Settings › ${app.settingsHome} first.</p>
      <p>Something wrong? <a href="${maker.feedbackUrl}" rel="noopener">Report a problem on Discord</a>.</p>
    </div>
  </div>
</section>`,
  });
}
