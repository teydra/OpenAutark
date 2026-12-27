// Owns: /legal/terms/ and /legal/privacy/, the plain copies of /terms/ and /privacy/ for the app in Google Play. An app there
// may not lead to a page that offers a download, and every normal page has a Download button in its header, menu and footer.
// Never: words of its own (the text comes from src/pages/terms.mjs and privacy.mjs) or a link to a download, to our GitHub,
// to an app store or to a page of this site with the header. test/legal.test.mjs reads the built pages.
import { site, maker } from './config.mjs';
import { esc, rootOf, abs, SITE_VERIFICATION } from './layout.mjs';

const PLAIN = ['terms', 'privacy'];
const STORES = ['apps.apple.com', 'apps.microsoft.com', 'play.google.com'];

// Where a link of the normal page leads on the plain one: an address, or null when only its words stay.
function plainHref(href) {
  if (/^(#|mailto:)/.test(href)) return href;
  const url = new URL(href, `${site.url}/`);
  if (url.host === new URL(site.url).host || url.hostname === 'openautark.com') {
    const slug = PLAIN.find((s) => url.pathname.replace(/\/$/, '').endsWith(`/${s}`));
    return slug ? `${rootOf()}legal/${slug}/${url.hash}` : null;
  }
  const ours = /(^|\.)(github\.com|githubusercontent\.com)$/.test(url.host) && /^\/teydra\b/i.test(url.pathname);
  return ours || STORES.includes(url.host) ? null : href;
}

export const plainLinks = (html) => html.replace(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g, (link, href, words) => {
  const to = plainHref(href);
  return to === null ? words : link.replace(`href="${href}"`, `href="${to}"`);
});

/** One plain page as { path: html }, for a page module's `extra`. `doc` is what the normal page is made of. */
export function legalPlain(slug, doc) {
  const root = rootOf();
  const text = doc.body(root)
    .replace(/<nav class="phero__crumbs"[\s\S]*?<\/nav>/, '') // the way back to the home page
    .replace(/ data-reveal\b/g, ''); // no script here to reveal the heading
  return { [`legal/${slug}/index.html`]: `<!doctype html>
<html lang="${site.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(`${doc.title} · ${site.name}`)}</title>
<meta name="description" content="${esc(doc.description)}">
<link rel="canonical" href="${abs(slug)}">
<meta name="robots" content="noindex,follow">
${SITE_VERIFICATION}
<meta name="theme-color" content="${site.themeColor}">
<meta name="color-scheme" content="light">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${root}assets/site.css">
</head>
<body class="legal-plain" data-page="legal-${slug}">
<main id="main">
${plainLinks(text)}
</main>
<footer class="wrap small muted">${site.name} · ${maker.company} · ${maker.location}</footer>
</body>
</html>` };
}
