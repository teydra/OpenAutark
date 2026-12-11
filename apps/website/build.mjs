// Owns: building the static site into dist/ (pages, platform pages, file redirects, crawler files, hosting config).
// Never: page copy (src/pages, src/data) or names and links (src/config.mjs). No dependencies: `node build.mjs`.
// Set SITE_URL to build for another address (base '/autark/' or '/'), APP_URL for the iPhone app's own origin (it refuses
// the site's or Meta Jarvis's host), the website release snapshot is versioned here, with no network fetch.
import { mkdir, rm, writeFile, readFile, cp, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { site, release, downloads, legacyFileLinks, movedPages, unlisted, platforms, maker, appUrl, appOriginProblem } from './src/config.mjs';
import { groups, allFeatures, STATUS } from './src/data/features.mjs';
import { faq } from './src/data/faq.mjs';
import { MARK_PATH, MARK_DOT } from './src/icons.mjs';
import { brandFiles } from './src/brand.mjs';
import { validateRelease } from './src/release-check.mjs';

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
// The iPhone web app sits in dist/<its folder>/ (e.g. dist/app/), outside the base path, on its own origin (config.mjs).
const appProblem = appOriginProblem(appUrl);
if (appProblem) { console.error(`APP_URL ${appUrl}: ${appProblem}`); process.exit(1); }
const APP_BASE = new URL(`${appUrl}/`).pathname; // '/app/'
// B-084: with an own domain at base '/' (openautark.com) the site's own /app/ would be the app's folder, so the app goes
// to dist-app/ instead: the Vercel project `autark` serves only that, and everything else there forwards to the site.
const appApart = !sub;
const appRoot = appApart ? join(root, 'dist-app') : dist;
const appDir = join(appRoot, ...APP_BASE.split('/').filter(Boolean));
const outApp = (rel, data) => write(join(appDir, rel), data);

// ── 1. current release facts ──
// The download snapshot is reviewed with the R2 map, not fetched from GitHub at build time.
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

const fontsCss = (await readFile(join(root, 'src/assets/fonts.css'), 'utf8')).replaceAll('url(./fonts/', 'url(../fonts/');
// The stylesheet is split by area; joined in this order (the cascade) it is still one request.
const cssParts = await Promise.all(['styles', 'home', 'downloads', 'pages', 'stats'].map((n) => readFile(join(root, `src/assets/${n}.css`), 'utf8')));
await out('assets/site.css', fontsCss + cssParts.join('\n'));
await out('assets/site.js', await readFile(join(root, 'src/assets/site.js'), 'utf8'));
await out('assets/stats.js', await readFile(join(root, 'src/assets/stats.js'), 'utf8')); // only the private /stats/ page loads it

const pageFiles = (await readdir(join(root, 'src/pages'))).filter((f) => f.endsWith('.mjs'));
const built = []; // every page written, in sitemap order (unlisted ones are left out of the sitemap)
for (const f of pageFiles) {
  if (f === 'app.mjs') continue; // the iPhone web app goes to its own folder below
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

// The iPhone web app (pages/app.mjs) at appUrl: its page, manifest, icons, and the shell and service worker generated
// from apps/desktop/src/ui/hosted into src/app/ (`node scripts/build.mjs --only hosted` there; here only copied).
// The site's old /app/ address only forwards there: nothing of the app runs on the site's origin.
const appPage = await import(pathToFileURL(join(root, 'src/pages/app.mjs')).href);
await outApp('index.html', appPage.default(rel));
for (const [path, data] of Object.entries(appPage.extra(rel))) await outApp(path, data);
for (const file of ['shell.js', 'sw.js']) {
  const from = join(root, 'src/app', file);
  if (existsSync(from)) await outApp(file, await readFile(from));
  else console.warn(`app ${file} missing: build it in apps/desktop with node scripts/build.mjs --only hosted`);
}
await outApp('app-icon.png', await readFile(join(root, 'public/apple-touch-icon.png')));
await outApp('app-icon-512.png', await readFile(join(root, 'public/icon-512.png')));
if (join(siteDir, 'app') === appDir) console.warn(`the site's base path is /: ${APP_BASE} also answers on the site's host. Give the app another folder in APP_URL.`);
else await out('app/index.html', `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>${site.name} on iPhone</title><meta http-equiv="refresh" content="0;url=${appUrl}/"><p>${site.name} on iPhone lives at <a href="${appUrl}/">${appUrl}/</a>.</p>`);
console.log('app', `${appUrl}/`, '→', appDir);

// ── 3. stable file links ──
// /get/<id> (and the old /download/checksums) answer with the newest file: vercel.json redirects them
// on Vercel; these small pages do the same on any other host.
// 24.11.2026: on openautark.com the Cloudflare worker (worker/worker.mjs) answers /get/<id> with a redirect to the newest file, and the\n// platform pages' buttons point there. These pages are what any other static host serves: /get/<id> leads to that platform's page.
const fileTarget = (d) => (d.id === 'checksums' ? `${site.url}/get/checksums` : `${site.url}/download/${d.page || d.id}/`);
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
const lastModified = { privacy: '2026-12-10', terms: '2026-12-01', ...Object.fromEntries(releasePages.map((s) => [s, rel.windows.date])) };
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

> ${site.name} is a free desktop app that gives one person their own AI company: a manager, specialist agents and a private secretary that work proactively — they wake up on schedules, messages, tasks and events instead of waiting for a prompt. It runs on the user's own computer and uses the AI plans the user already pays for (ChatGPT plans through OpenAI Codex, paid Claude plans through Claude Code). The user chooses one of two modes: in Trust AI mode agents work with the user's rights and text steers them; in Secure mode (preselected) the app asks before every shell command, declined steps are not executed, and the app refuses stored cards and the pay or order buttons it recognises in its browser; a purchase or post it cannot see or recognise is not stopped by code. Settings, skills and memory are open files the AI can change itself. An Android app and an iPhone web app join the same company. Made by ${maker.company} (${maker.location}).

Key facts:
- Current version: ${rel.mac.version === W.version ? `${W.version} for Windows, macOS and Linux` : `${W.version} for Windows and Linux (macOS stays at ${rel.mac.version}, see below)`} (released ${W.date}). Windows x64 installer, about ${W.sizeMb} MB, code-signed (publisher Open Source Developer Meral Anna Hees); SmartScreen may still warn once while the new certificate builds reputation. macOS universal DMG (version ${rel.mac.version}, about ${rel.mac.sizeMb} MB), notarized by Apple; the ZIP (version ${rel.macZip.version}, about ${rel.macZip.sizeMb} MB) contains the same notarized app. Linux x64: a .deb for Ubuntu and Linux Mint (about ${rel.linuxDeb.sizeMb} MB) and an AppImage for other distributions (about ${rel.linux.sizeMb} MB).
- Phone: Android app ${rel.android.version} (Lite APK, about ${rel.android.sizeMb} MB, Android 8+, installed from outside the Play Store; phone control by AI is not part of this download, developers can install the full version with adb); it joins the user's company with the user's My ID or the Company ID ("Enter a code", accepted on a device of the company) in any network. iPhone: no App Store app; the web app at ${appUrl}/ (Safari, Add to Home Screen, iOS 17+) joins the same way, reaches the company's devices through the meeting server end-to-end encrypted, and shows the company's own interface. A company is equal devices: no device is the main one. Agents cannot use other iPhone apps: iOS allows that to no app.
- Price: free download, no account, no subscription from ${maker.company}. AI usage is billed by the user's own AI providers.
- Data: local-first. Chats, tasks, memory, agents and the secrets catalog live on the user's PC. No Autark server holds user data; one meeting server run by Teydra Lab helps the user's devices find each other and passes only end-to-end encrypted traffic. What agents read for a task goes to the AI providers the user connects.
- Privacy: no tracking of individuals (no device or installation ID, account, cookie or fingerprint). The apps and the download buttons add anonymous usage counts to plain counters: at most once an hour, platform and hour only (since 0.3.38 also on how many of the last 7 days the app was used, a number 1 to 7); one switch, "Count my use anonymously", on by default, switches it off for all of a person's devices (computer and Android); the iPhone app sends none. No IP address is stored by us. Details: ${site.url}/privacy/#counts
- Access: two modes, chosen on the first start and changeable in Settings › Security. Trust AI: agents work with the user's rights; agreements the user writes steer them, and three switches (spending, messages to other people, publishing) can make the app ask before its own tools take such a step, and before the pay, send or post buttons it recognises in its browser. Secure (preselected): the app asks the user before every shell command, and before operating apps or the phone, messages, posts, sign-ins and changes to its setup, and a declined step is not executed ("BLOCKED – not executed"). In Secure mode the app refuses stored cards and the pay or order buttons it recognises in its browser, and its own window, its security settings and the Windows lock screen stay closed; a purchase or post it cannot see or recognise is not stopped by code. In Secure mode a web search is open and a site not on the list asks first; a site the user allows always stays open, also where the browser is signed in, and an allowed command is not checked for what it touches. Details: ${site.url}/access/
- Secrets are used by ID (secret://...); values stay out of prompts and known values are masked in output.
- Provider sign-in only through the official CLIs; the Autark app does not read, copy or forward provider tokens. An agent with full access could still open those folders.
- Status labels on this site: ${statusNote}.
- Source code: public under Apache-2.0 at ${release.repoUrl}. ${site.name} is open source.

## Pages

- [Overview](${site.url}/): what ${site.name} is, downloads for every device, the problem, how it works, the open system, access.
- [All capabilities](${site.url}/product/): every feature with its honest status.
- [How it works](${site.url}/how-it-works/): the short start, the organisation, wake-ups, engines, open files, browser, memory, data.
- [Access and data](${site.url}/access/): Trust AI and Secure mode, what each enforces and what Secure does not cover, the first questions, secrets by ID, data and backups, install steps for Windows (signed), macOS (notarized) and Linux, what is not proven yet.
- [Compare](${site.url}/compare/): ${site.name} vs. chat apps, automation tools, agent frameworks and similar agent products.
- [FAQ](${site.url}/faq/): ${faq.length} answered questions.
- [Download](${site.url}/download/): every platform, PC first, then phone; requirements, checksums, permanent links.
${platforms.map((p) => `- [${site.name} for ${p.os}](${site.url}/download/${p.id}/): ${p.detail}; ${p.file ? 'the download and the install steps' : 'how to add it and join with a code'}.`).join('\n')}
- [Changelog](${site.url}/changelog/): every public release.
- [About](${site.url}/about/): ${maker.company}, ${maker.founder}, why it exists.
- [Privacy](${site.url}/privacy/): what the meeting server sees, connected calendars (kept only on your PC), voluntary encrypted feedback, anonymous counts, this website.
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
    android: { ...rel.android, page: `${site.url}/download/android/`, status: 'preview', minAndroid: 8, store: false, connects: 'with the My ID or Company ID through the meeting server, end-to-end encrypted' },
    iphone: { page: `${site.url}/download/iphone/`, app: `${appUrl}/`, status: 'web app on the Home Screen, shows the company\'s own interface', minIos: 17, appStore: false, phoneControl: false, connects: 'with the My ID or Company ID through the meeting server, end-to-end encrypted' },
  },
  repository: release.repoUrl,
  downloads: Object.fromEntries(downloads.map((d) => [d.id, { stable: `${site.url}/${d.path}`, page: fileTarget(d) }])),
  engines: { available: ['OpenAI Codex (ChatGPT plan)', 'Claude Code (paid Claude plan)'], early: ['API keys: OpenAI, Anthropic, Google, OpenRouter, DeepInfra, Groq, Mistral, xAI, DeepSeek, Kimi, Qwen, any server speaking a supported protocol', 'Local servers: Ollama, LM Studio, llama.cpp, vLLM', 'Plan CLIs over ACP: Gemini CLI, GitHub Copilot CLI, Kimi Code (never seen in a live run)'] },
  access: {
    modes: ['Trust AI', 'Secure'],
    defaultMode: 'Secure (preselected on the first start; changeable in Settings › Security)',
    trustAi: "agents work with the user's rights; text steers them; spending, messages and publishing can be set to ask before the app’s own tools take such a step, and before the pay, send or post buttons the app recognises in its browser",
    secure: "the app asks before every shell command, and before apps, the phone, messages, posts, sign-ins and setup changes; declined steps are not executed; stored cards and the pay or order buttons the app recognises in its browser are refused; a purchase or post it cannot see or recognise is not stopped by code",
    secureNotCovered: 'a site the user allows always stays open, also where the browser is signed in; what an allowed command touches is not checked',
    guardianModel: false,
    moneyLimit: false,
    stopAllAgentWork: 'this PC only, holds across a restart',
  },
  privacy: { dataLocation: 'user\'s own computer', vendorServersHoldData: false, meetingServer: 'run by Teydra Lab, connects devices, end-to-end encrypted, replaceable', individualTracking: false, individualTrackingNote: 'no device or installation ID, account, cookie or fingerprint is sent or stored with any count; the apps send no app version, content or location; we store no IP address', anonymousUsageCounts: { what: 'plain counters only: each signal adds 1 to a number; nothing says which device or person it came from', desktop: 'on by default, one switch "Count my use anonymously" for all of a person\'s devices (since 0.3.49; no switch on a computer from 0.3.29 to 0.3.48): while the app is in use, at most one signal per hour adds 1 to a counter for that hour and platform; the first signal of a day also adds 1 to that day\'s active-devices counter and, from 0.3.38, 1 to one of seven "used on N of the last 7 days" counters; no ID, version or content', android: 'same signals, sent only while the app is in front; the same switch "Count my use anonymously" (on by default; off sends nothing)', iphone: 'none: the iPhone app sends no usage signal', website: 'download-click counter only: a click on a download button adds 1 to a counter for that day and platform; nothing is sent when you only read the site', ipAddress: 'Google receives the IP address as with any internet request; we store none and the counters carry none', policy: `${site.url}/privacy/#counts` }, appReadsProviderTokens: false, connectedCalendars: "read and stored only on the user's PC (entries 7 days back to 60 days ahead, sign-ins encrypted); never on Teydra Lab servers; what an agent reads goes to the user's AI provider; Remove deletes them", policy: `${site.url}/privacy/`, terms: `${site.url}/terms/` },
  openSource: true,
  license: 'Apache-2.0',
  statusLabels,
  capabilities: allFeatures.map(({ id, title, status, text, groupTitle }) => ({ id, group: groupTitle, title, status, text })),
  faq,
  updated: rel.windows.date,
}, null, 2));

// ── 6. hosting ──
// The iPhone web app's CSP (in the spirit of the desktop's APP_CSP): only this origin's scripts, the company's UI relayed by
// the app's service worker, blob: media and frames for files and mini-apps, wss: for the meeting server.
const APP_CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data:",
  "connect-src 'self' wss:", "frame-src 'self' blob:", "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"].join('; ');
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
    // Everywhere but the iPhone web app: no camera, microphone or location.
    { source: `/((?!${APP_BASE.slice(1)}).*)`, headers: [{ key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }] },
    // The iPhone web app (its own folder, outside the base path): dictation and calls need the microphone and camera; a
    // strict CSP of its own (connect-src wss: for the meeting server); the shell, its worker and the page are always revalidated.
    { source: `${APP_BASE}(.*)`, headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
      { key: 'Content-Security-Policy', value: APP_CSP },
      { key: 'X-Frame-Options', value: 'DENY' },
    ] },
    { source: `${APP_BASE}(|index.html|shell.js|sw.js|app.webmanifest)`, headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
  ],
}, null, 2));

// B-084: the app's own deploy folder (Vercel project `autark`): the app with its headers; every other path there
// retires /autark with 410; other non-app paths forward to the public site.
if (appApart) await write(join(appRoot, 'vercel.json'), JSON.stringify({
  $schema: 'https://openapi.vercel.sh/vercel.json',
  routes: [
    // Gone, not moved: terminate before normalization or the general site redirect.
    { src: '/autark(?:/.*)?', status: 410 },
    { src: APP_BASE.slice(0, -1), headers: { Location: APP_BASE }, status: 308 },
    { src: `/((?!${APP_BASE.slice(1)}).*)`, headers: { Location: `${site.url}/$1` }, status: 308 },
    ...[
    { source: '/(.*)', headers: [{ key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }] },
    { source: `${APP_BASE}(.*)`, headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
      { key: 'Content-Security-Policy', value: APP_CSP },
      { key: 'X-Frame-Options', value: 'DENY' },
    ] },
    { source: `${APP_BASE}(|index.html|shell.js|sw.js|app.webmanifest)`, headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    ].map(({ source, headers }) => ({ src: source, headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])), continue: true })),
    { handle: 'filesystem' },
  ],
}, null, 2));

console.log('done →', dist, appApart ? `(app → ${appRoot})` : '');
