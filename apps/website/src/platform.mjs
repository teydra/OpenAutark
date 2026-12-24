// Owns: one page per platform at /download/<id>/ (Windows, macOS, Linux, Android, iPhone): a big button,
// the facts of the file, the install steps and the way back to the other platforms.
// Never: install wording (data/install.mjs) or file names and versions (config.mjs, release facts).
import { site, release, platforms, stores } from './config.mjs';
import { page, pageHero, esc, platformRows, countNotice } from './layout.mjs';
import { icon } from './icons.mjs';
import { installSteps } from './data/install.mjs';

const { files } = release;
// The plain text of each <li> of an install step list, for the HowTo structured data.
const stepTexts = (html) => [...html.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => m[1].replace(/<br>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim());

// What differs per platform. `needs` is one sentence each; `check` is the hash command for the downloaded file.
const facts = {
  windows: {
    title: `Download ${site.name} for Windows`,
    h1: `${site.name} for <em>Windows.</em>`,
    lead: 'The installer for Windows 10 and 11, 64-bit. Free, no account. The install needs no admin rights; Windows then asks for one optional permission so agents can operate the screen, and you can say No.',
    needs: ['Windows 10 or 11, 64-bit (x64). Developed and tested most on Windows 11.', 'At least one AI: a ChatGPT plan, a paid Claude plan, an API key or a local model.'],
    check: `Get-FileHash "$HOME\\Downloads\\${files.windows}" -Algorithm SHA256`,
    update: 'One click on the small update icon installs the new version; the app closes and opens again by itself.',
  },
  mac: {
    title: `Download ${site.name} for macOS`,
    h1: `${site.name} for <em>macOS.</em>`,
    lead: 'One universal app for Apple silicon and Intel, notarized by Apple. Free, no account.',
    needs: ['macOS on Apple silicon or Intel.', 'At least one AI: a ChatGPT plan, a paid Claude plan, an API key or a local model.'],
    // Shown only on this page, not in install.mjs: /access shares that file and stays unchanged.
    after: 'After setup, macOS asks <em>Allow “Autark” to find devices on local networks?</em> Choose <em>Allow</em>: that is how Autark finds your phone and your other PCs in the same network. If you choose <em>Don’t Allow</em>, they still connect through the meeting server, only slower.',
    check: `shasum -a 256 ${release.macDownload.file}`,
    update: 'The app is built to replace itself at an update where macOS allows it; that path has not run on a real Mac yet, and otherwise the update icon leads to the download.',
  },
  linux: {
    title: `Download ${site.name} for Linux`,
    h1: `${site.name} for <em>Linux.</em>`,
    lead: 'A .deb package for Ubuntu and Linux Mint, an AppImage for other distributions. x64. Free, no account.',
    needs: ['The .deb is for Ubuntu and Linux Mint; we tried it on Ubuntu 24.04 and Linux Mint 22.2.', 'Linux x64, a working Chromium sandbox and a running system keyring. Needs libnss3 and libasound2, no libfuse2 needed. glibc 2.32 or newer. Without a keyring, secrets cannot be stored; there is no plain-text fallback.', 'Browser sandbox on Ubuntu 24.04 and newer, with the AppImage: it walls websites in Autark’s browser off from your PC. The terminal line under “Other ways to install” sets it up. If you downloaded the file yourself, a double-click in Files starts it with the sandbox. Started another way, for example from a terminal, it runs without the sandbox until you run one command once. Autark shows that command under Settings › General.', 'At least one AI: a ChatGPT plan, a paid Claude plan, an API key or a local model.', 'Computer control runs over AT-SPI; mouse and keyboard input work on X11 only.'],
    check: `sha256sum ${files.linuxDeb}`,
    update: `One click on the small update icon installs the new version and starts ${site.name} again. With the .deb, your system asks for your password.`,
  },
  android: {
    title: `${site.name} for Android`,
    h1: `${site.name} on <em>Android.</em>`,
    lead: `Your company in your pocket. The app joins your whole company, not one device: the same chats, tasks and notifications as every device of the company. Agents and data stay on your own computers.`,
    needs: ['Android 8 or newer.', `${site.name} running on at least one of your computers. The phone joins with your My ID or the Company ID, in any network.`],
    check: `sha256sum ${files.android}`,
    update: 'When a new version exists, a line at the top of the app says so. Update downloads it in the app with its progress, checks it against the published SHA-256, and Android installs it over the old one after you confirm. A later update may also install by itself, without a dialog, while the app is idle (Android 12 or newer, once installs from Autark are allowed; Android can still ask). Most changes need no new APK at all, because the interface comes from your company’s devices.',
    note: 'This is a preview, signed with our own key and installed from outside the Play Store. The big button is the Lite version, without phone control by agents. Tell us what breaks on your phone.',
  },
  iphone: {
    title: `${site.name} on iPhone`,
    h1: `${site.name} on <em>iPhone.</em>`,
    lead: `Your company in your pocket, free in the App Store. The app joins your company with your My ID, in any network, end to end encrypted, with notifications and the microphone. Agents and data stay on your own computers.`,
    needs: ['An iPhone with iOS 17 or newer.', `${site.name} running on at least one of your computers. The iPhone finds them with your My ID through the meeting server, in any network.`],
    update: 'Updates come through the App Store.',
    note: `The app is new: tell us what breaks on your iPhone.`,
  },
};

// Android: the main button serves Lite; the full version is linked separately for developers.
// Describe the Chrome and Android prompts before visitors download the APK.
const androidLite = () => `<p class="small plat-hero__alt" data-chrome-note style="flex-basis:100%;max-width:38em;margin:10px 0 0">Autark for Android: chat with your team, tasks, voice and calls, connected to your PC. Chrome will ask whether to keep the file: tap <em>Download anyway</em>. Android may recommend a scan: tap <em>Scan app</em>, wait about a minute, then tap <em>Install</em>.</p><p class="small muted plat-hero__alt" style="flex-basis:100%;max-width:38em;margin:6px 0 0"><strong>Phone control</strong> is not part of this download. Developers can install the full version with adb: <a href="${site.url}/get/android-full" data-dl="android-full">/get/android-full</a>.</p>`;

// Windows: the direct download stays the main way; the Store is a quiet line below it. A Store install is the same installer
// and updates itself the same way (.github/release-ci/README.md, "Microsoft Store").
const windowsStore = () => `<p class="small muted plat-hero__alt" style="flex-basis:100%;max-width:none;margin:10px 0 0"><span style="display:block;max-width:38em">Prefer the Microsoft Store? <a href="${stores.microsoft}" rel="noopener">Get ${site.name} from the Microsoft Store</a>. The version there can be a few releases behind this download. ${site.name} finds newer versions itself either way, and one click installs them.</span></p>`;

// Linux: two files, the .deb first. The click steps for both stand right under the buttons (a downloaded AppImage needs one
// permission switch before a double-click starts it). They are the page's only install steps (#steps).
const linuxStart = () => `<div class="prose linux-start" id="steps"><h2>Open ${site.name} without a terminal</h2>${installSteps.linux()}</div>`;

const linuxButtons = (rel) => `<a class="btn btn--ink btn--lg plat-hero__btn" href="${site.url}/get/linux-deb" data-dl="linux-deb">${icon('linux')}<span>Download for Ubuntu &amp; Mint</span><span class="btn__meta">v${esc(rel.linuxDeb.version)} · .deb · ${rel.linuxDeb.sizeMb} MB</span></a><a class="btn btn--ghost btn--lg" href="${site.url}/get/linux" data-dl="linux">AppImage for other Linux</a>${linuxStart()}`;

function bigButton(p, rel) {
  if (p.id === 'linux') return linuxButtons(rel);
  if (!p.file) return `<a class="btn btn--ink btn--lg" href="${stores.apple}" rel="noopener">${icon(p.icon)}<span>Get it on the App Store</span></a><a class="btn btn--ghost btn--lg" href="#steps">How to connect</a>`;
  const v = rel[p.id];
  const meta = v ? `<span class="btn__meta"${p.id === 'windows' ? ' data-rel="windows-meta"' : ''}>v${esc(v.version)} · ${v.sizeMb} MB</span>` : '';
  return `<a class="btn btn--ink btn--lg plat-hero__btn" href="${site.url}/get/${p.id}" data-dl="${p.id}">${icon(p.icon)}<span>Download for ${p.short || p.os}</span>${meta}</a>${p.alt ? `<a class="btn btn--ghost btn--lg" href="${site.url}/get/${p.id}-zip">${p.alt.label}</a>` : ''}${p.id === 'android' ? androidLite() : p.id === 'windows' ? windowsStore() : ''}`;
}

// Two files on Linux: size, name and hash of each.
function linuxFacts(rel) {
  const both = [[files.linuxDeb, rel.linuxDeb, '.deb'], [files.linux, rel.linux, 'AppImage']];
  return `<dl class="plat-facts" data-reveal style="--d:3">
    <div><dt>Version</dt><dd>${esc(rel.linux.version)}</dd></div>
    <div><dt>Released</dt><dd>${esc(rel.linux.date)}</dd></div>
    <div><dt>Size</dt><dd>${both.map(([, v, kind]) => `${kind}: about ${v.sizeMb} MB`).join('<br>')}</dd></div>
    <div><dt>Files</dt><dd>${both.map(([file]) => `<code>${esc(file)}</code>`).join('<br>')}</dd></div>
    ${rel.sums ? `<div><dt>SHA-256</dt><dd>${both.map(([file, , kind]) => `${kind} <code class="plat-hash">${esc(rel.sums[file] || '')}</code>`).join('<br>')}</dd></div>` : ''}
  </dl>`;
}

function fileFacts(p, rel) {
  if (!p.file) return '';
  const v = rel[p.id] || {};
  if (p.id === 'linux') return linuxFacts(rel);
  return `<dl class="plat-facts" data-reveal style="--d:3">
    <div><dt>Version</dt><dd>${esc(v.version || 'latest')}${p.versionLabel ? ` (${esc(p.versionLabel)})` : ''}</dd></div>
    <div><dt>Released</dt><dd>${esc(v.date || '–')}</dd></div>
    <div><dt>Size</dt><dd>${v.sizeMb ? `about ${v.sizeMb} MB` : '–'}</dd></div>
    <div><dt>File</dt><dd><code>${esc(p.file)}</code></dd></div>
    ${rel.sums?.[p.file] ? `<div><dt>SHA-256</dt><dd><code class="plat-hash">${esc(rel.sums[p.file])}</code></dd></div>` : ''}
  </dl>
  ${p.versionNote ? `<p class="small" style="margin:12px 0 0"><strong>${esc(p.versionNote)}</strong></p>` : ''}
  ${`<p class="small muted" style="margin:14px 0 0">The button downloads <code>${esc(p.file)}</code>${p.id === 'mac' ? (p.file === p.alt.file ? '. A DMG of the same app comes back later.' : `; the ZIP button downloads ${rel.macZip && rel.macZip.version !== v.version ? `version ${esc(rel.macZip.version)} (the DMG above is version ${esc(v.version)})` : 'the same app'} as <code>${esc(p.alt.file)}</code>. Both files are listed in <a href="${site.url}/get/checksums" rel="nofollow">SHA256SUMS.txt</a>.`) : ` from <a href="${release.releasesUrl}" rel="noopener">our release on GitHub</a>.${rel.sums?.[p.file] ? ' Compare it with the SHA-256 above.' : ''}`}</p>`}`;
}

function platformPage(p, rel) {
  const f = facts[p.id];
  const steps = installSteps[p.id]();
  const slug = `download/${p.id}`;
  const v = p.id === 'linux' ? rel.linuxDeb : rel[p.id]; // Linux: the facts of the first button
  const description = p.file
    ? `${f.title}${v ? ` ${v.version}` : ''}: ${p.detail}${v?.sizeMb && p.id !== 'linux' ? `, about ${v.sizeMb} MB` : ''}. Free, no account. The install steps you will see, what you need, and how to check the file.`
    : `${site.name} on iPhone: free in the App Store, iOS 17 or newer. The app joins your company with your My ID. What works, how to connect, and what iOS does not allow.`;
  const ld = [{
    '@type': 'HowTo', name: p.file ? `How to install ${site.name} on ${p.os}` : `How to use ${site.name} on an iPhone`, totalTime: 'PT5M',
    step: stepTexts(steps.split('</ol>')[0]).map((text, i) => ({ '@type': 'HowToStep', position: i + 1, text })),
  }];
  if (p.file) ld.push({ '@type': 'SoftwareApplication', '@id': `${site.url}/${slug}/#app`, name: `${site.name} for ${p.os}`, operatingSystem: p.os, applicationCategory: 'BusinessApplication', downloadUrl: `${site.url}/${slug}/`, ...(v ? { softwareVersion: v.version, fileSize: `${v.sizeMb} MB` } : {}), isAccessibleForFree: true, offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' }, isPartOf: { '@id': `${site.url}/#software` } });

  return page({
    slug, rel, title: f.title, description, ld, trail: [['Download', 'download']],
    body: (root) => `
${pageHero({ root, crumb: p.os, trail: [['Download', 'download']], title: f.h1, lead: f.lead, actions: bigButton(p, rel) })}
${['windows', 'mac', 'linux'].includes(p.id) ? `<aside class="wrap" aria-label="On your phone" data-phone-hint hidden><p class="callout"><span><strong>On your phone?</strong> This file runs on ${p.os}. Open this page there: <button class="btn btn--sm btn--ghost" type="button" data-share="${site.url}/${slug}/" style="margin-left:6px;vertical-align:middle">Share link</button> <button class="btn btn--sm btn--ghost" type="button" data-copy="${site.url}/${slug}/" style="vertical-align:middle">Copy link</button></span></p></aside>` : ''}
${p.id === 'windows' ? `<aside class="wrap" aria-labelledby="next-h" style="margin-top:32px;margin-bottom:26px"><div class="prose" style="border:1px solid var(--line-2);border-radius:14px;padding:22px 24px">
  <h2 id="next-h" style="margin-top:0;font-size:24px">What happens next</h2>
  <ol>
    <li><strong>Check the signature before you open the file.</strong> Open PowerShell from the Start menu and run:
      <pre style="margin:.7em 0 .6em;padding:12px 14px;background:var(--paper-3);border-radius:10px;white-space:pre-wrap;font-size:13px;line-height:1.6"><code>Get-AuthenticodeSignature "$HOME\\<wbr>Downloads\\<wbr>${files.windows}" | Format-List Status, @{n='Publisher';<wbr>e={<wbr>$_.<wbr>SignerCertificate.<wbr>Subject}}</code></pre>
      <button class="btn btn--sm btn--ghost" type="button" data-copy="Get-AuthenticodeSignature &quot;$HOME\\Downloads\\${files.windows}&quot; | Format-List Status, @{n='Publisher';e={$_.SignerCertificate.Subject}}" style="--bh:44px;min-height:44px;margin:0 0 .6em">Copy</button><br>If you saved it elsewhere, change the path. Status must be <strong>Valid</strong> and the publisher must begin with <strong>CN=Open Source Developer Meral Anna Hees</strong>. If the name differs or the status is anything else, do not continue and <a href="https://teydralab.com/kontakt">contact us</a>.</li>
    <li><strong>Start it.</strong> Windows may show a blue box, “Windows protected your PC”. Choose <em>“More info”</em>. Choose <em>“Run anyway”</em> only if the publisher line contains <strong>Open Source Developer Meral Anna Hees</strong>. Otherwise choose <em>“Don’t run”</em> and <a href="https://teydralab.com/kontakt">contact us</a>.</li>
    <li><strong>Install.</strong> Keep “only for me”: the install itself needs no admin rights. Near the end, or when Autark first starts, Windows asks for one optional permission (the prompt may say “Windows PowerShell”) so agents can operate the screen. You can say <em>No</em>.</li>
    <li><strong>Set up.</strong> Autark opens and guides you through setup, where you connect an AI you already use: a ChatGPT plan, a paid Claude plan, an API key or a local model.</li>
  </ol>
</div></aside>
<aside class="wrap" aria-label="Windows security notice"><div style="max-width:748px"><p class="small"><strong>Windows security notice:</strong> As an optional, additional check you can <a href="#verify">compare the SHA-256 with the release checksums</a>; a matching hash confirms the published file, not its safety. Do not disable Windows protection. If installation is blocked, stop and <a href="https://teydralab.com/kontakt">contact us</a>.</p></div></aside>` : ''}
<section class="section section--tight">
  <div class="wrap">
    ${fileFacts(p, rel)}
    <div class="layout-doc" style="margin-top:clamp(40px,6vw,72px)">
      <nav class="toc" aria-label="On this page"><b>On this page</b><a href="#needs">What you need</a>${p.id === 'linux' ? '' : `<a href="#steps">${p.file ? 'Install' : 'Set it up'}</a>`}${f.check ? '<a href="#verify">Check the file</a>' : ''}<a href="#updates">Updates</a><a href="#other">Other devices</a></nav>
      <div class="prose">
        <h2 id="needs">What you need</h2>
        <ul>${f.needs.map((n) => `<li>${n}</li>`).join('')}</ul>
        ${p.id === 'linux' ? '' : `<h2 id="steps">${p.file ? `Install on ${p.os}` : 'Set it up'}</h2>
        ${steps}`}${f.after ? `
        <p>${f.after}</p>` : ''}
        ${f.note ? `<div class="callout">${icon('spark')}<div>${f.note}</div></div>` : ''}
        ${f.check ? `<h2 id="verify">Check the file</h2>
        <p>Every release publishes <a href="${site.url}/get/checksums" rel="nofollow">SHA256SUMS.txt</a>. The hash of your download must match the line for <code>${esc(p.id === 'linux' ? files.linuxDeb : p.file)}</code>${p.id === 'linux' ? ` (for the AppImage, use <code>${esc(files.linux)}</code> here and in the command)` : ''}:</p>
        <p><code>${p.id === 'windows' ? esc(f.check).replaceAll('\\', '\\<wbr>').replaceAll('&quot;', '"') : esc(f.check)}</code> <button class="btn btn--sm btn--ghost" type="button" data-copy="${esc(f.check)}" style="margin-left:8px;vertical-align:middle">Copy</button></p>` : ''}
        <h2 id="updates">Updates</h2>
        <p>${f.update}</p>
        <p class="small muted">${p.file ? 'This link always serves the newest public release. ' : ''}<a href="${site.url}/download/" rel="noopener">All downloads</a> · <a href="${root}changelog/">Changelog</a>${p.file && countNotice(root) ? ` · ${countNotice(root)}` : ''}</p>
      </div>
    </div>
  </div>
</section>
<section class="section section--paper2 section--tight" id="other" aria-labelledby="other-h">
  <div class="wrap">
    <h2 class="h3" id="other-h" style="margin-bottom:28px">Your other <em>devices.</em></h2>
    ${platformRows(root, p.id)}
  </div>
</section>`,
  });
}

// One page per platform; build.mjs writes them and lists them in the sitemap.
export const platformPages = (rel) => platforms.map((p) => ({ slug: `download/${p.id}`, html: platformPage(p, rel) }));
