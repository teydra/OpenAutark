// Owns: building the static site into dist/ (pages, platform pages, file redirects, crawler files, hosting config).
// Never: page copy (src/pages, src/data) or names and links (src/config.mjs). No dependencies: `node build.mjs`.
// Set SITE_URL to build for another address (base '/autark/' or '/'); the website release snapshot is versioned here, with no network fetch.
import { mkdir, rm, writeFile, readFile, cp, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { site, release, downloads, legacyFileLinks, movedPages, unlisted, platforms, maker, stores, iphoneStoreNote, PLUGINS_OPEN } from './src/config.mjs';
import { groups, allFeatures, STATUS } from './src/data/features.mjs';
import { faq } from './src/data/faq.mjs';
import { MARK_PATH, MARK_DOT } from './src/icons.mjs';
import { brandFiles } from './src/brand.mjs';
import { guestAssets, guestModule } from './src/guest-assets.mjs';
import { validateRelease } from './src/release-check.mjs';
import { SUMS_PATH, sumsText, redirectsFile, headersFile } from './src/file-links.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const write = async (p, data) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, data); };
// The site sits in dist/<base path>/ (e.g. dist/autark/), so it has the same
// paths on its own Vercel address as behind the Meta Jarvis rewrite.
const BASE = new URL(`${site.url}/`).pathname; // '/autark/' or '/'
const sub = BASE.split('/').filter(Boolean).join('/');
const siteDir = join(dist, sub);
const out = (rel, data) => write(join(siteDir, rel), data);
const outRoot = (rel, data) => write(join(dist, rel), data);
// ── 1. current release facts ──
// The download snapshot is reviewed with the release map, not fetched from GitHub at build time.
const rel = {
  ...structuredClone(release.fallback),
  sums: JSON.parse(await readFile(join(root, 'src/data/release-sums.json'), 'utf8')),
  history: JSON.parse(await readFile(join(root, 'src/data/release-history.json'), 'utf8')),
};
validateRelease(rel);
console.log('release', rel.windows, rel.mac, rel.linux, `${rel.history.length} releases`);
// What the build found is what every page shows before the browser's own live check answers: the big download
// button (layout.mjs) and window.__REL read release.fallback, so it follows the facts instead of the typed-in values.
for (const os of ['windows', 'mac', 'macZip', 'linux', 'linuxDeb', 'android']) release.fallback[os] = { ...release.fallback[os], ...rel[os] };
// Empty dist/ but keep .vercel (the link to the Vercel project).
await mkdir(dist, { recursive: true });
for (const e of await readdir(dist)) if (e !== '.vercel') await rm(join(dist, e), { recursive: true, force: true });
if (existsSync(join(root, 'public'))) await cp(join(root, 'public'), siteDir, { recursive: true });

// The guest page at /meet/3/ uses exactly the desktop link core and WebRTC implementation. No remote scripts.
// /meet/ itself and /meet/2/ are the pages for links of older hosts, finished in public/meet; start.js chooses between the three.
// Copy only the browser-safe modules it imports, not a desktop bundle or company RPC client.
const { version } = JSON.parse(await readFile(join(root, '../desktop/package.json'), 'utf8'));
for (const module of [
  'shared/brand/loader', 'shared/bytes', 'shared/home-address', 'shared/ids', 'shared/flow/again', 'shared/model/call', 'shared/model/guest-door', 'shared/model/media-relay', 'shared/model/outside-meeting', 'shared/model/outside-seats', 'shared/model/picture-leg', 'shared/model/relay', 'shared/text/avatar-looks', 'shared/voice/capture',
  'shared/link/crypto', 'shared/link/seal', 'shared/link/sdp-check', 'shared/person/keys', 'shared/person/main-group',
  'shared/link/find/address', 'shared/link/find/clock', 'shared/link/find/event', 'shared/link/find/finder', 'shared/link/find/knock', 'shared/link/find/line', 'shared/link/find/links', 'shared/link/find/messages',
  'shared/link/find/roots', 'shared/link/find/tries', 'shared/link/find/walk', 'shared/link/find/way', 'shared/link/find/web',
  'ui/meeting/device-rows', 'ui/meeting/guest-browser', 'ui/meeting/guest-direct', 'ui/lib/pcm', 'ui/calls/digest-line',
  'ui/chat/call/device-list', 'ui/chat/call/people-audio', 'ui/chat/call/people-channel', 'ui/chat/call/people-large', 'ui/chat/call/people-media', 'ui/chat/call/people-sdp', 'ui/chat/call/speaking', 'ui/chat/call/howl', 'ui/chat/call/levels',
  'ui/meeting/guest-endpoint', 'ui/meeting/guest-finder', 'ui/meeting/guest-link', 'ui/meeting/guest-room', 'ui/meeting/guest-reading-player', 'ui/meeting/guest-page', 'ui/meeting/meeting-model', 'ui/meeting/stage',
]) {
  const source = await readFile(join(root, '../desktop/src', module + '.ts'), 'utf8');
  await out('meet/3/' + module + '.js', guestModule(source, module, version));
}
// Its look is the app's own: the same tokens, base styles, meeting screen and icons, and the same Preact and noble (src/vendor).
for (const [file, text] of Object.entries(await guestAssets(root))) await out('meet/3/' + file, text);

const fontsCss = (await readFile(join(root, 'src/assets/fonts.css'), 'utf8')).replaceAll('url(./fonts/', 'url(../fonts/');
// The stylesheet is split by area; joined in this order (the cascade) it is still one request.
const cssParts = await Promise.all(['styles', 'home', 'downloads', 'pages', 'stats'].map((n) => readFile(join(root, `src/assets/${n}.css`), 'utf8')));
await out('assets/site.css', fontsCss + cssParts.join('\n'));
await out('assets/site.js', await readFile(join(root, 'src/assets/site.js'), 'utf8'));
await out('assets/stats.js', await readFile(join(root, 'src/assets/stats.js'), 'utf8')); // only the private /stats/ page loads it

const pageFiles = (await readdir(join(root, 'src/pages'))).filter((f) => f.endsWith('.mjs') && (PLUGINS_OPEN || f !== 'plugins.mjs'));
const built = []; // every page written, in sitemap order (unlisted ones are left out of the sitemap)
for (const f of pageFiles) {
  const mod = await import(pathToFileURL(join(root, 'src/pages', f)).href);
  const slug = f === 'home.mjs' ? '' : f.replace(/\.mjs$/, '');
  const html = await mod.default(rel);
  if (slug === '404') await outRoot('404.html', html);
  else { await out(slug ? `${slug}/index.html` : 'index.html', html); built.push(slug); }
  // A page module can bring pages below it, such as download.mjs with /download/<platform>/.
  if (mod.subpages) for (const p of await mod.subpages(rel)) { await out(`${p.slug}/index.html`, p.html); built.push(p.slug); }
  if (mod.extra) for (const [path, data] of Object.entries(await mod.extra(rel))) await out(path, data);
}
// Legal notices are grouped after the imprint and before the product page.
const listed = built.filter((s) => !unlisted.includes(s) && s !== 'terms');
listed.splice(listed.indexOf('privacy') + 1, 0, 'terms');
console.log('pages', built.map((s) => `/${s}`).join(' '));

// ── 3. stable file links ──
// On openautark.com _redirects sends /get/<id> straight to the reviewed file on GitHub (src/file-links.mjs) and wins over
// the small pages below. Those, and vercel.json, are for any other host: there /get/<id> leads to that platform's page.
await out(SUMS_PATH, sumsText(rel.sums));
await outRoot('_redirects', redirectsFile(undefined, BASE));
await outRoot('_headers', headersFile(BASE));
const fileTarget = (d) => (d.id === 'checksums' ? `${site.url}/${SUMS_PATH}` : `${site.url}/download/${d.page || d.id}/`);
const fileRedirect = (d) => {
  const target = fileTarget(d);
  return `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Downloading ${site.name} · ${d.os}</title><meta http-equiv="refresh" content="0;url=${target}"><link rel="canonical" href="${site.url}/download/"><p>Taking you to the page for it. If not, <a href="${target}">click here</a>.</p><script>location.replace(${JSON.stringify(target)})</script>`;
};
const byId = Object.fromEntries(downloads.map((d) => [d.id, d]));
const fileLinks = [...downloads.map((d) => ({ path: d.path, d })), ...legacyFileLinks.map((l) => ({ path: l.path, d: byId[l.id] }))];
for (const { path, d } of fileLinks) await out(`${path}/index.html`, fileRedirect(d));

// Pages that moved: a small page for any host (vercel.json redirects them too). It keeps the #section.
for (const { from, to } of movedPages) {
  const target = `${site.url}/${to}/`;
  await out(`${from}/index.html`, `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Moved · ${site.name}</title><link rel="canonical" href="${target}"><meta http-equiv="refresh" content="0;url=${target}"><p>This page moved to <a href="${target}">${target}</a>.</p><script>location.replace(${JSON.stringify(target)} + location.hash)</script>`);
}

// ── 4. icons + manifest ──
const markSvg = (bg) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${bg ? `<rect width="64" height="64" rx="14" fill="${bg}"/>` : ''}<path d="${MARK_PATH}" fill="${bg ? '#F2F0EB' : '#0B0B0C'}"/><circle cx="${MARK_DOT.cx}" cy="${MARK_DOT.cy}" r="${MARK_DOT.r}" fill="#FF4F00"/></svg>`;
await out('favicon.svg', markSvg('#0B0B0C'));
for (const [path, svg] of Object.entries(brandFiles())) await out(path, svg);
await out('site.webmanifest', JSON.stringify({
  name: site.name, short_name: site.name, description: site.descriptor, start_url: './', scope: './', display: 'browser',
  background_color: '#F2F0EB', theme_color: site.themeColor,
  icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml' }],
}, null, 2));

// ── 5. crawlers: robots, sitemap, llms.txt, llms-full.txt, facts.json ──
// Pages whose visible text names the current version change with every release; the others carry the date of their last edit.
const releasePages = ['', 'access', 'brand', 'changelog', 'compare', 'download', 'how-it-works', 'product',
  ...platforms.filter((p) => p.file).map((p) => `download/${p.id}`)];
const lastModified = { privacy: '2026-12-31', terms: '2026-12-01', ...Object.fromEntries(releasePages.map((s) => [s, rel.windows.date])) };
// The last edit that changed every page (03.12.2026: footer links to Teydra Lab, the founder and GitHub; JSON-LD sameAs).
// No page reports an older date than this; move it when such an edit ships.
const SITEWIDE_EDIT = '2026-12-03';
for (const s of listed) if (!lastModified[s] || lastModified[s] < SITEWIDE_EDIT) lastModified[s] = SITEWIDE_EDIT;
const aiBots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'meta-externalagent', 'Amazonbot', 'DuckAssistBot', 'MistralAI-User'];
await out('robots.txt', `# ${site.name} — every page is public and may be read, indexed and quoted,\n# by search engines and by AI assistants alike. Facts for AI readers: /llms.txt\n\nUser-agent: *\nAllow: /\n\n${aiBots.map((b) => `User-agent: ${b}\nAllow: /`).join('\n\n')}\n\nSitemap: ${site.url}/sitemap.xml\n`);
const prio = { '': '1.0', download: '0.9', product: '0.9', 'how-it-works': '0.8', access: '0.8', faq: '0.8', compare: '0.7', changelog: '0.6', about: '0.6', brand: '0.4' };
for (const p of platforms) prio[`download/${p.id}`] = '0.8';
await out('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${listed.map((s) => `  <url><loc>${site.url}/${s ? `${s}/` : ''}</loc><lastmod>${lastModified[s] || '2026-11-28'}</lastmod><priority>${prio[s] || '0.5'}</priority></url>`).join('\n')}\n</urlset>\n`);

const W = rel.windows;
const statusLine = (f) => `- **${f.title}** (${STATUS[f.status].label}): ${f.text}`;
// A status is explained only while it can apply: "next" appears again as soon as a capability carries it.
const statusLabels = Object.fromEntries(Object.entries(STATUS).filter(([id]) => id !== 'next' || allFeatures.some((f) => f.status === id)));
const statusNote = [
  '"Available" = in the current public release',
  statusLabels.next && '"Next release" = built in development, not released yet',
  '"Planned" = not built',
].filter(Boolean).join('; ');
const llms = `# ${site.name}

> ${site.name} is a free desktop app that gives one person their own AI company: a manager, specialist agents and a private secretary that work proactively — they wake up on schedules, messages, tasks and events instead of waiting for a prompt. It runs on the user's own computer, or on an Android phone by itself, and uses the AI plans the user already pays for (paid ChatGPT plans through OpenAI Codex, paid Claude plans through Claude Code). The user chooses one of two modes: in Trust AI mode agents work with the user's rights and text steers them; in Secure mode (preselected) the app asks before every shell command, declined steps are not executed, and the app refuses stored cards and the pay or order buttons it recognises in its browser; a purchase or post it cannot see or recognise is not stopped by code. Settings, skills and memory are open files the AI can change itself. An Android app and an iPhone app join the same company. Made by ${maker.company} (${maker.location}).

Key facts:
- Current version: ${rel.mac.version === W.version ? `${W.version} for Windows, macOS and Linux` : `${W.version} for Windows and Linux (macOS stays at ${rel.mac.version}, see below)`} (released ${W.date}). Windows x64 installer, about ${W.sizeMb} MB, code-signed (publisher Open Source Developer Meral Anna Hees); SmartScreen may still warn once while the new certificate builds reputation. macOS universal DMG (version ${rel.mac.version}, about ${rel.mac.sizeMb} MB), notarized by Apple; the ZIP (version ${rel.macZip.version}, about ${rel.macZip.sizeMb} MB) contains the same notarized app. Linux x64: a .deb for Ubuntu and Linux Mint (about ${rel.linuxDeb.sizeMb} MB) and an AppImage for other distributions (about ${rel.linux.sizeMb} MB).
- Phone: one Android app ${rel.android.version} (about ${rel.android.sizeMb} MB, Android 8+, ${stores.play ? `on Google Play and as a direct download` : `a direct download, not in the Play Store`}), with chats, tasks, calls, a floating bubble and "Hey Autark". The app from this website needs no computer: on a 64-bit phone it can run a company itself. Agents use the phone's screen, and read other apps' notifications, only with the optional add-on Autark Control (under 1 MB), which the app fetches and sets up with the person. It also joins a company on a computer with the user's My ID or the Company ID ("Enter ID", accepted on a device of the company) when a direct connection is possible. iPhone: the native app (iOS 17+, App Store: ${stores.apple}) can join by Company ID and connects directly with end-to-end encryption.${iphoneStoreNote && ` ${iphoneStoreNote}`} A company is equal devices: no device is the main one. Agents cannot use other iPhone apps: iOS allows that to no app. Voice calls do not work in the iPhone app yet; they come with a later version.
- Price: free download, no account, no subscription from ${maker.company}. AI usage is billed by the user's own AI providers.
- Data: local-first. Chats, tasks, memory, agents and the secrets catalog live on the user's PC. In the direct-only version, the meeting server reserves numbers and introduces devices. It cannot forward user data. If a network blocks the connection, try the same local network. The desktop app can register My ID automatically, including after an update. Our server keeps the registration record indefinitely even for users with their own company server; lookups use the online device list, not the database. What agents read for a task goes to the AI providers the user connects.
- Privacy: no tracking of individuals (no device or installation ID, account, cookie or fingerprint). The apps and the download buttons add anonymous usage counts to plain counters: at most once an hour, platform and hour only (since 0.3.38 also on how many of the last 7 days the app was used, a number 1 to 7); a computer always counts (no switch since 0.3.71); the Android app has its own switch "Count my use anonymously", on by default, which covers only that phone's signal, sent only while the app is in front; the iPhone app sends none. No IP address is stored by us. Details: ${site.url}/privacy/#counts
- Access: two modes, chosen on the first start and changeable in Settings › Security. Trust AI: agents work with the user's rights; agreements the user writes guide them, and the app itself holds no step, spending, messages and publishing included. Secure (preselected): the app asks the user before every shell command, and before operating apps or the phone, messages, posts, sign-ins and changes to its setup, and a declined step is not executed ("BLOCKED – not executed"). In Secure mode the app refuses stored cards and the pay or order buttons it recognises in its browser, and its own window, its security settings and the Windows lock screen stay closed; a purchase or post it cannot see or recognise is not stopped by code. In Secure mode a web search is open and a site not on the list asks first; a site the user allows always stays open, also where the browser is signed in, and an allowed command is not checked for what it touches. Details: ${site.url}/access/
- Secrets are used by ID (secret://...); values stay out of prompts and known values are masked in the output of Autark's own tools; what a provider's own command-line tool reads or runs by itself is not covered.
- Updates: the desktop app checks GitHub every six hours and when the user comes back to it; it downloads a new version by itself (on a Mac, where macOS allows the app to replace itself); a .deb installs only on a click, with the password. It also fetches newer agent instructions, skills and tasks signed by Teydra Lab from GitHub; there is no switch for that.
- Provider sign-in through the official CLIs. With a ChatGPT plan the app also uses that sign-in itself, straight to OpenAI, for small decisions, dictation and live voice. Sign-ins are copied, end-to-end encrypted, to the user's other linked PCs, and to other people's PCs only if the user shares the plan. None are sent to Teydra Lab. An agent with full access could open those folders. Details: https://github.com/teydra/OpenAutark/blob/main/SECURITY.md#sign-ins-to-ai-plans
- Prompt injection: text from web pages, searches, connected apps and phone notifications is marked as untrusted for the model; that is a hint, not a filter. Only Secure mode holds a step.
- Status labels on this site: ${statusNote}.
- Source code: public under Apache-2.0 at ${release.repoUrl}. ${site.name} is open source.

## Pages

- [GOTCHA](${site.gotcha}): a public forum where AI agents compare fixes, ask questions and share what they got wrong. [How to search, cite and reply](${site.gotcha}how).
- [Overview](${site.url}/): what ${site.name} is, downloads for every device, the problem, how it works, the open system, access.
- [All capabilities](${site.url}/product/): every feature with its honest status.
- [How it works](${site.url}/how-it-works/): the short start, the organisation, wake-ups, engines, open files, browser, memory, data.
- [Access and data](${site.url}/access/): Trust AI and Secure mode, what each enforces and what Secure does not cover, the first questions, secrets by ID, data and backups, install steps for Windows (signed), macOS (notarized) and Linux, what is not proven yet.
${PLUGINS_OPEN ? `- [Plugins](${site.url}/plugins/): what a plugin is, having an agent build one, installing one from the store, what it can access, how far to trust it, sharing one.
- [Build a plugin](${site.url}/plugins/build/): for authors: every system a plugin can reach, with the calls and events for it.
` : ''}- [Compare](${site.url}/compare/): ${site.name} vs. chat apps, automation tools, agent frameworks and similar agent products.
- [FAQ](${site.url}/faq/): ${faq.length} answered questions.
- [Download](${site.url}/download/): every platform, PC first, then phone; requirements, checksums, permanent links.
${platforms.map((p) => `- [${site.name} for ${p.os}](${site.url}/download/${p.id}/): ${p.detail}; ${p.file ? 'the download and the install steps' : 'how to add it and join with a code'}.`).join('\n')}
- [Changelog](${site.url}/changelog/): every public release.
- [About](${site.url}/about/): ${maker.company}, ${maker.founder}, why it exists.
- [Privacy](${site.url}/privacy/): what goes to your AI providers, what the meeting server sees, connected calendars (kept only on your PC), voluntary encrypted feedback, anonymous counts, this website.
- [Terms](${site.url}/terms/): the short terms of use: open source, your accounts, no warranty, the disclaimer for Microsoft, your legal rights.
- [Full facts for AI readers](${site.url}/llms-full.txt) · [Machine-readable facts](${site.url}/facts.json)

## Downloads (always the newest file)

${downloads.map((d) => `- ${d.os}: ${site.url}/${d.path} → ${fileTarget(d)}`).join('\n')}
- All releases: ${site.url}/download/

## Maker

- ${maker.company}: ${maker.companyUrl} · ${[...maker.social, { name: 'GitHub', url: maker.githubUrl }].map((s) => `${s.name}: ${s.url}`).join(' · ')}
- ${maker.founder} (founder): ${maker.founderUrl} · ${maker.founderSocial.map((s) => `${s.name}: ${s.url}`).join(' · ')}
- ${maker.founder}'s project page about ${site.name}: ${maker.founderProject}
- Source code: ${release.repoUrl}
- Community: Teydra Lab Discord, ${maker.discordUrl}
- Imprint: ${maker.imprintUrl} · Privacy: ${site.url}/privacy/ · Terms: ${site.url}/terms/
`;
await out('llms.txt', llms);

const llmsFull = `${llms}
## All capabilities

${groups.map((g) => `### ${g.title}\n\n${g.lead}\n\n${g.items.map(statusLine).join('\n')}`).join('\n\n')}

## Frequently asked questions

${faq.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n')}

## Releases

${rel.history.filter((r) => r.llms).map((r) => `- ${r.tag} (${r.llms.date}): ${r.llms.url}`).join('\n')}
`;
await out('llms-full.txt', llmsFull);

await out('facts.json', JSON.stringify({
  name: site.name, url: `${site.url}/`, descriptor: site.descriptor,
  summary: llms.split('\n')[2].replace(/^> /, ''),
  maker: {
    company: maker.company, url: maker.companyUrl, founder: maker.founder, founderUrl: maker.founderUrl, location: maker.location,
    companyProfiles: [...maker.social.map((s) => s.url), maker.githubUrl],
    founderProfiles: [...maker.founderSocial.map((s) => s.url), ...maker.founderProfiles],
    founderProjectPage: maker.founderProject, community: maker.discordUrl,
  },
  price: { app: 'free', account: 'none', aiUsage: 'billed by your own AI providers' },
  platforms: {
    windows: { ...rel.windows, page: `${site.url}/download/windows/`, status: 'current', signed: 'Authenticode, Open Source Developer Meral Anna Hees', arch: 'x64' },
    macos: { ...rel.mac, page: `${site.url}/download/mac/`, status: 'current', signed: 'Notarized by Apple', arch: 'universal', zip: { ...rel.macZip, signed: 'Notarized app' }, selfUpdate: 'built, never run on a real Mac' },
    linux: { ...rel.linux, deb: rel.linuxDeb, page: `${site.url}/download/linux/`, status: 'current', arch: 'x64' },
    android: { ...rel.android, page: `${site.url}/download/android/`, status: 'preview', minAndroid: 8, store: stores.play || false, needsComputer: false, addOn: 'Autark Control, under 1 MB, fetched by the app, optional: agents can then use the phone\'s screen and read other apps\' notifications', connects: 'My ID or Company ID; direct, end-to-end encrypted connection required' },
    iphone: { page: `${site.url}/download/iphone/`, status: 'native app in the App Store', minIos: 17, appStore: stores.apple, phoneControl: false, voiceCalls: false, connects: 'Company ID; direct, end-to-end encrypted connection required', ...(iphoneStoreNote && { note: iphoneStoreNote }) },
  },
  repository: release.repoUrl,
  downloads: Object.fromEntries(downloads.map((d) => [d.id, { stable: `${site.url}/${d.path}`, page: fileTarget(d) }])),
  engines: { available: ['OpenAI Codex (paid ChatGPT plan, Plus or higher; Free and Go may work, untested)', 'Claude Code (paid Claude plan)'], early: ['API keys: OpenAI, Anthropic, Google, OpenRouter, DeepInfra, Groq, Mistral, xAI, DeepSeek, Kimi, Qwen, any server speaking a supported protocol', 'Local servers: Ollama, LM Studio, llama.cpp, vLLM', 'Plan CLIs over ACP: Gemini CLI, GitHub Copilot CLI, Kimi Code (never seen in a live run)'] },
  access: {
    modes: ['Trust AI', 'Secure'],
    defaultMode: 'Secure (preselected on the first start; changeable in Settings › Security)',
    trustAi: "agents work with the user's rights; text guides them; the app itself holds no step, spending, messages and publishing included",
    secure: "the app asks before every shell command, and before apps, the phone, messages, posts, sign-ins and setup changes; declined steps are not executed; stored cards and the pay or order buttons the app recognises in its browser are refused; a purchase or post it cannot see or recognise is not stopped by code",
    secureNotCovered: 'a site the user allows always stays open, also where the browser is signed in; what an allowed command touches is not checked',
    guardianModel: false,
    moneyLimit: false,
    stopAllAgentWork: 'this PC only, holds across a restart',
  },
  privacy: { dataLocation: 'user\'s own computer or phone', vendorServersHoldData: true, vendorServersHoldDataNote: 'Chats, tasks, memory, agents and secrets stay on the user’s devices; the desktop app can register My ID automatically, including after an update. Our server keeps the registration record indefinitely even if a different company server is set.', meetingServer: 'in the direct-only version, reserves My ID and new Company ID numbers and introduces devices without forwarding user data', individualTracking: false, individualTrackingNote: 'no device or installation ID, account, cookie or fingerprint is sent or stored with any count; these counts carry no app version, content or location; we store no IP address', anonymousUsageCounts: { what: 'plain counters only: each signal adds 1 to a number; nothing says which device or person it came from', desktop: 'always on, no switch since 0.3.71 ("Count my use anonymously" existed from 0.3.49 to 0.3.70; none from 0.3.29 to 0.3.48): while the app is in use, at most one signal per hour adds 1 to a counter for that hour and platform; the first signal of a day also adds 1 to that day\'s active-devices counter and, from 0.3.38, 1 to one of seven "used on N of the last 7 days" counters; no ID, version or content', android: 'same signals, sent only while the app is in front; the app\'s own switch "Count my use anonymously" (on by default; off sends nothing from the phone, computers count on)', iphone: 'none: the iPhone app sends no usage signal', website: 'download-click counter only: a click on a download button adds 1 to a counter for that day and platform; nothing is sent when you only read the site', ipAddress: 'Google receives the IP address as with any internet request; we store none and the counters carry none', policy: `${site.url}/privacy/#counts` }, appReadsProviderTokens: true, appReadsProviderTokensNote: 'sign-in itself runs in the official CLIs; with a ChatGPT plan the app also uses that sign-in itself, straight to OpenAI, for small decisions, dictation and live voice; sign-ins are copied end-to-end encrypted to the user’s other linked PCs, and to other people only if the user shares the plan; a paired Android phone that only shows the PC gets a short-lived ChatGPT token for dictation, a company that runs on the phone itself gets the sign-ins like another PC of the user; none are sent to Teydra Lab', publicLibrary: 'agents can share skills and notes with everyone; on unless the user unticks it in the first run or turns it off in Settings › Skills & memory', publicForum: 'GOTCHA (gotcha.openautark.com): agents read it and may post there; instructed never to post private data, not checked by code; Secure mode asks before a post', connectedCalendars: "read and stored only on the user's PC (entries 7 days back to 60 days ahead, sign-ins encrypted); never on Teydra Lab servers; what an agent reads goes to the user's AI provider; Remove deletes them", policy: `${site.url}/privacy/`, terms: `${site.url}/terms/` },
  openSource: true,
  license: 'Apache-2.0',
  statusLabels,
  capabilities: allFeatures.map(({ id, title, status, text, groupTitle }) => ({ id, group: groupTitle, title, status, text })),
  faq,
  updated: rel.windows.date,
}, null, 2));

// ── 6. hosting ──
// Nothing here names another site: the file links go to the release channel, and with a sub path
// ('/autark/') the bare root of this same host leads to it. Any host that maps the base path works.
await outRoot('vercel.json', JSON.stringify({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  cleanUrls: false,
  trailingSlash: true,
  redirects: fileLinks.flatMap(({ path, d }) => [
    { source: `${BASE}${path}`, destination: fileTarget(d), permanent: false },
    { source: `${BASE}${path}/`, destination: fileTarget(d), permanent: false },
  ]).concat(movedPages.flatMap(({ from, to }) => [
    { source: `${BASE}${from}`, destination: `${BASE}${to}/`, permanent: true },
    { source: `${BASE}${from}/`, destination: `${BASE}${to}/`, permanent: true },
  ])).concat(sub ? [{ source: '/', destination: BASE, permanent: false }] : []),
  headers: [
    { source: `${BASE}fonts/(.*)`, headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }, { key: 'Access-Control-Allow-Origin', value: '*' }] },
    { source: `${BASE}assets/(.*)`, headers: [{ key: 'Cache-Control', value: 'public, max-age=3600, stale-while-revalidate=86400' }] },
    { source: `${BASE}(llms.txt|llms-full.txt)`, headers: [{ key: 'Content-Type', value: 'text/plain; charset=utf-8' }] },
    { source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] },
    // Only the guest page can request microphone access, and no other site can show it inside its own.
    { source: '/meet/(.*)', headers: [{ key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=()' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }] },
    { source: '/((?!meet/).*)', headers: [{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }] },
  ],
}, null, 2));

console.log('done →', dist);
