// Owns: the name, the address, the release channel, every download and every outside link.
// Never: page copy or markup; pages read from here.
// Renaming the product or moving the site = edit this file (or set SITE_URL) and rebuild.
import { readFileSync } from 'node:fs';

// Where the finished site lives: origin plus base path, no trailing slash.
// A shared host with a base path builds into the matching dist/ subfolder;
// 'https://openautark.com' builds into dist/ with base '/' (today's own domain). Every canonical URL,
// internal link, sitemap entry, redirect and social card follows it; nothing else needs changing.
// B-084 (08.11.2026, owner): the one public site is openautark.com; the Meta Jarvis address only forwards there.
const SITE_URL = (process.env.SITE_URL || 'https://openautark.com').trim().replace(/\/+$/, '');

export const site = {
  name: 'Autark',
  // Short line next to the name (search results, social cards, app stores).
  descriptor: 'Your own AI company, on your own computer',
  url: SITE_URL,
  gotcha: 'https://gotcha.openautark.com/',
  lang: 'en',
  locale: 'en_US',
  themeColor: '#0A0A0B',
};

// ── The release switch ──
// false: the public builds still carry the working name; features marked 'next' are built but not released.
// true, set with the rename release: the names below switch in one step, 'next' features count as available,
// and the sentences about the working name and the coming release leave the site. README.md, "Beim Release".
export const RENAMED = true;

const NAMES = {
  // Since the bridge release 0.3.3 the one public home is teydra/OpenAutark. These equal
  // apps/desktop/package.json (productName, artifactName, publish.repo) and apps/android. There is one Android app. A release
  // carries the same APK a second time as autark-android-lite.apk, for the updates of the ended Lite app; the site links the one name.
  repo: 'teydra/OpenAutark',
  app: 'Autark',
  files: { windows: 'autark-windows-x64.exe', macDmg: 'Autark-0.3.78-mac-universal-notarized.dmg', macZip: 'autark-mac-universal-notarized.zip', linux: 'autark-linux-x64.AppImage', linuxDeb: 'autark-linux-x64.deb', android: 'autark-android.apk' },
};

// What /get/mac serves: 'zip' or 'dmg'. 'dmg' only after the published DMG of that release passed its check on macOS.
// Whether the release has the DMG is a separate fact (MAC_DMG in worker/release-map.mjs), so switching needs no upload;
// /get/mac-zip is always the ZIP. Button, install steps, hash command and llms.txt follow this one value, and
// release-check.mjs stops the build when worker/release-map.mjs does not match it.
export const MAC_DOWNLOAD = 'dmg';
const macDownload = { zip: { label: 'ZIP', file: NAMES.files.macZip }, dmg: { label: 'DMG', file: NAMES.files.macDmg } }[MAC_DOWNLOAD];

// Public release channel. Asset names carry no version, so
// `/releases/latest/download/<file>` always serves the newest build.
const { repo } = NAMES;
export const release = {
  repo,
  renamed: RENAMED,
  repoUrl: `https://github.com/${repo}`,
  releasesUrl: `https://github.com/${repo}/releases`,
  latestUrl: `https://github.com/${repo}/releases/latest`,
  api: `https://api.github.com/repos/${repo}/releases`,
  // The channels the changelog lists (newest channel first); only the public one, since the old repo is private.
  historyApis: [`https://api.github.com/repos/${repo}/releases`],
  asset: (file) => `https://github.com/${repo}/releases/latest/download/${file}`,
  files: NAMES.files,
  macDownload,
  // What the installed app is called on the person's PC. The data folder follows the product name;
  // the workspace folder and workforce.db keep their names across the rename (apps/desktop keep list).
  app: {
    name: NAMES.app,
    macBundle: `${NAMES.app}.app`,
    dataFolder: {
      windows: `%APPDATA%\\${NAMES.app}`,
      mac: `~/Library/Application Support/${NAMES.app}`,
      linux: `~/.config/${NAMES.app}`,
    },
    workspace: '~/Workforce',
    // Where Back up and the data folder sit: one Settings page, group Advanced, in 0.2.9; the About page after it.
    settingsHome: RENAMED ? 'About' : 'Advanced',
  },
  // Shown before the live check answers, and to crawlers. Refreshed by the
  // build from the GitHub API when the network is available.
  fallback: {
    "windows": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 143
    },
    "mac": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 312
    },
    "macZip": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 280
    },
    "linux": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 160
    },
    "linuxDeb": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 135
    },
    "android": {
      "version": "0.3.78",
      "date": "2026-12-31",
      "sizeMb": 34
    }
  },
};

// The app's pages in the stores. `play` stays empty until people can really install the app from Google Play; then
// 'https://play.google.com/store/apps/details?id=com.teydralab.autark.android' goes in here, and /download/android/ shows
// Google Play as its main button and the direct download as the second (platform.mjs; test/android.test.mjs has both states).
export const stores = {
  apple: 'https://apps.apple.com/app/id6842164989',
  microsoft: 'https://apps.microsoft.com/store/detail/XPDC6KN7QFTL32',
  play: '',
};
// false: joining a company with its Company ID does not work on the iPhone yet, and the site says so (iphoneCodeNote in
// data/install.mjs). true, once the released iPhone app can do it: that sentence leaves every page.
export const IPHONE_COMPANY_ID = false;
// Until Apple has approved the iPhone app that goes with 0.3.78: the App Store still has 0.3.65. Then '' and the sentence
// leaves /download/, /download/iphone/, the FAQ, the llms texts and facts.json.
export const iphoneStoreNote = 'The iPhone app in the App Store today can’t reach a computer with version 0.3.78 over the internet. The new iPhone version comes as soon as Apple has approved it.';

// Every platform, in the order the site shows them: PC first, then phone.
// Each gets its own page at /download/<id>/ with one big button and the install steps (build.mjs).
// `file` is the release asset behind the button; the iPhone has none (its button opens the App Store).
export const platforms = [
  { id: 'windows', kind: 'pc', os: 'Windows', icon: 'windows', detail: 'Windows 10/11 · x64 installer', file: NAMES.files.windows },
  { id: 'mac', kind: 'pc', os: 'macOS', short: 'Mac', icon: 'apple', detail: `Universal · Apple silicon + Intel · ${macDownload.label}`, file: macDownload.file, alt: { label: 'ZIP', file: NAMES.files.macZip },
    // The preview label belongs to the macOS platform, not to a particular release.
    versionLabel: 'macOS preview', versionNote: 'Apple notarized the app in both the DMG and ZIP.' },
  { id: 'linux', kind: 'pc', os: 'Linux', icon: 'linux', detail: 'x64 · .deb or AppImage', file: NAMES.files.linux },
  { id: 'android', kind: 'phone', os: 'Android', icon: 'android', detail: 'Android 8 or newer · APK', file: NAMES.files.android },
  { id: 'iphone', kind: 'phone', os: 'iPhone', icon: 'phone', detail: 'App Store · iOS 17 or newer', file: null },
];
export const platformKinds = [{ id: 'pc', label: 'PC' }, { id: 'phone', label: 'Phone' }];

// The site's own stable file addresses: /get/<id> redirects to the reviewed file in its GitHub release
// (file-links.mjs), so when the repository changes, links in posts, in the app and in search results keep
// working. The older /download/<id> addresses keep working too: windows, mac, linux and android are the
// platform pages now, checksums still redirects to the file.
export const downloads = [
  ...platforms.filter((p) => p.file).map(({ id, os, detail, file }) => ({ id, os: id === 'linux' ? 'Linux (AppImage)' : os, detail: id === 'linux' ? 'x64 · AppImage' : detail, file, path: `get/${id}` })),
  { id: 'mac-zip', os: 'macOS (ZIP)', detail: 'Universal · Apple silicon + Intel · ZIP', file: NAMES.files.macZip, page: 'mac', path: 'get/mac-zip' },
  // Ubuntu and Linux Mint get the .deb (first button on the Linux page); /get/linux stays the AppImage.
  { id: 'linux-deb', os: 'Linux (.deb)', detail: 'Ubuntu and Linux Mint · x64 · .deb', file: NAMES.files.linuxDeb, page: 'linux', path: 'get/linux-deb' },
  { id: 'checksums', os: 'Checksums', detail: 'SHA-256 of every file', file: 'SHA256SUMS.txt', path: 'get/checksums' },
];
// Old file addresses that still answer with the file itself (the platform ids became pages).
export const legacyFileLinks = [{ path: 'download/checksums', id: 'checksums' }];

const DISCORD_URL = 'https://discord.gg/2MXxH8c3ee';
export const maker = {
  company: 'Teydra Lab',
  companyUrl: 'https://teydralab.com/',
  founder: 'Stanislaus Hees',
  founderUrl: 'https://stanislaushees.com/',
  founderProject: 'https://stanislaushees.com/projekte/autark/',
  location: 'Austria',
  // The family Autark grew up in. Only the About page tells that story; nav, footer and home stay on Autark.
  umbrella: 'Meta Jarvis',
  bookTitle: 'KI ins eigene Produkt',
  bookUrl: 'https://stanislaushees.com/b/1/',
  pressUrl: 'https://stanislaushees.com/presse/',
  award: 'Startup category winner, Beyond Optimization Crowd in Motion Challenge, 16th Austrian Innovation Forum (2026)',
  awardUrl: 'https://stanislaushees.com/notizen/austrian-innovation-forum-2026/',
  imprintUrl: 'https://openautark.com/impressum/', // this site's own imprint (pages/impressum.mjs), 16.11.2026
  privacyUrl: 'https://teydralab.com/privacy-policy',
  contactUrl: 'https://teydralab.com/kontakt',
  feedbackUrl: DISCORD_URL,
  discordUrl: DISCORD_URL, // permanent invitation to the Teydra Lab Discord (17.11.2026)
  // The company's own channels (footer, About, JSON-LD sameAs). LinkedIn: the public company page; the numeric
  // address /company/123134392 asks visitors to sign in first (checked 03.12.2026).
  social: [
    { name: 'LinkedIn', url: 'https://www.linkedin.com/company/teydralab-chatbot/' },
    { name: 'YouTube', url: 'https://www.youtube.com/@TeydraLab' },
    { name: 'X', url: 'https://x.com/teydralab' },
    { name: 'Instagram', url: 'https://www.instagram.com/teydralab/' },
    { name: 'TikTok', url: 'https://www.tiktok.com/@teydralab' },
  ],
  // The GitHub account that holds this app's source (release.repoUrl) and the book's repository.
  githubUrl: 'https://github.com/teydra',
  // The founder's own channels (03.12.2026, one list for all three sites: stanislaushees.com, teydralab.com, openautark.com).
  // LinkedIn is /in/stanislaus-hees, never the older …-364966432 address.
  founderSocial: [
    { name: 'LinkedIn', url: 'https://www.linkedin.com/in/stanislaus-hees' },
    { name: 'YouTube', url: 'https://www.youtube.com/@StanislausHees' },
    { name: 'X', url: 'https://x.com/StanislausHees' },
    { name: 'Instagram', url: 'https://www.instagram.com/stanislaus.hees/' },
    { name: 'TikTok', url: 'https://www.tiktok.com/@stanislaus.hees' },
  ],
  // Profiles that are his but not channels to follow from the footer (JSON-LD sameAs only).
  founderProfiles: ['https://news.ycombinator.com/user?id=stanislaushees', 'https://teydralab.com/stanislaus-hees'],
};

// The plugin store's switch. false: its list is not public yet, so the site says nothing of plugins: no page, no link, no sitemap
// entry. true in the change that opens the store.
export const PLUGINS_OPEN = false;

// Pages, in navigation order. `nav` = shown in the header.
export const pages = [
  { slug: '', title: 'Home' },
  { slug: 'product', title: 'Product', nav: true },
  { slug: 'how-it-works', title: 'How it works', nav: true },
  { slug: 'access', title: 'Access and data', nav: true },
  ...(PLUGINS_OPEN ? [
    { slug: 'plugins', title: 'Plugins' },
    { slug: 'plugins/build', title: 'Build a plugin' },
  ] : []),
  { slug: 'compare', title: 'Compare' },
  { slug: 'faq', title: 'FAQ', nav: true },
  { slug: 'download', title: 'Download' },
  { slug: 'changelog', title: 'Changelog' },
  { slug: 'about', title: 'About' },
  { slug: 'brand', title: 'Brand' },
];

// Pages that moved. The old address keeps working: a redirect on Vercel and a small page on any other host.
// /app/ was the iPhone web app until 17.12.2026; its Home Screen icons still open that address.
export const movedPages = [{ from: 'safety', to: 'access' }, { from: 'app', to: 'download/iphone' }];

// Pages that are built but stay out of the sitemap and search results (robots noindex).
export const unlisted = ['pair', 'my-id', 'stats'];

// Anonymous counters (25.11.2026): a click on a download button adds 1 to one counter per day and platform in the
// Firestore of the Autark feedback project (rules: apps/desktop/resources/feedback/firestore.rules, privacy: /privacy/).
// Nothing identifies the visitor: no id, no cookie, no address stored. The web API key is public by design (restricted to
// the Firestore API; the rules decide what may be written). It is the one the desktop build ships in
// apps/desktop/resources/feedback/receiver.json, which this build reads too (COUNTS_API_KEY overrides it). Without a usable
// key the site is built without counting – the buttons work the same.
// `authKey` belongs to the private stats page only (COUNTS_AUTH_KEY: a second browser key for Firebase sign-in).
const API_KEY = /^[A-Za-z0-9_-]{30,60}$/;
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
function readCounts() {
  let file = {};
  try { file = JSON.parse(readFileSync(new URL('../../desktop/resources/feedback/receiver.json', import.meta.url), 'utf8')); } catch { /* no local receiver file */ }
  const key = String(process.env.COUNTS_API_KEY || file.apiKey || '').trim();
  const project = String(process.env.COUNTS_PROJECT || file.project || 'autark-feedback-7').trim();
  if (!API_KEY.test(key) || !PROJECT_ID.test(project)) return null;
  const authKey = String(process.env.COUNTS_AUTH_KEY || '').trim();
  return { project, key, authKey: API_KEY.test(authKey) ? authKey : '' };
}
export const counts = readCounts();
