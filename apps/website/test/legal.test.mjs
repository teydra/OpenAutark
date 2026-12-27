// Owns: the plain pages /legal/terms/ and /legal/privacy/, read as the build wrote them: the same text and anchors as
// /terms/ and /privacy/, and no link that leads to a download, to our GitHub, to an app store or to a page with the header.
// Never: the text itself (privacy.test.mjs) or a network. Run: node --test apps/website/test/
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { site } = await import('../src/config.mjs');
const { plainLinks } = await import('../src/legal-plain.mjs');
const built = (path) => readFileSync(join(root, 'dist', new URL(`${site.url}/`).pathname, path), 'utf8');
const mainOf = (html) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const words = (html) => html.replace(/<nav class="phero__crumbs"[\s\S]*?<\/nav>/, '').replace(/<\/?a\b[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const ids = (html) => [...mainOf(html).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
const hrefs = (html) => [...html.matchAll(/\bhref="([^"]*)"/g)].map((m) => m[1]);

before(() => { execFileSync(process.execPath, [join(root, 'build.mjs')], { cwd: root, env: { ...process.env, OFFLINE: '1' }, stdio: 'pipe' }); });

for (const slug of ['terms', 'privacy']) {
  test(`/legal/${slug}/ says the same as /${slug}/, with the same anchors`, () => {
    const plain = built(`legal/${slug}/index.html`);
    const normal = built(`${slug}/index.html`);
    assert.equal(words(mainOf(plain)), words(mainOf(normal)));
    assert.deepEqual(ids(plain), ids(normal));
    if (slug === 'privacy') assert.ok(ids(plain).includes('meeting-server'), 'the app opens this section');
  });

  test(`/legal/${slug}/ leads to no download, no store, not to our GitHub and to no page with the header`, () => {
    const html = built(`legal/${slug}/index.html`);
    const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(links.length > 5, 'its links are read');
    for (const href of links) {
      if (href.startsWith('#')) { assert.ok(ids(html).includes(href.slice(1)), `${href} has its place on the page`); continue; }
      const url = new URL(href, `${site.url}/legal/${slug}/`);
      if (url.host === new URL(site.url).host || url.hostname === 'openautark.com') assert.match(url.pathname, /\/legal\/(terms|privacy)\/$/, href);
      assert.doesNotMatch(href, /download|\/get\/|\/releases|\.apk|\.exe|\.dmg|\.zip|\.deb|appimage/i);
      assert.doesNotMatch(href, /github(usercontent)?\.com\/teydra/i);
      assert.doesNotMatch(url.hostname, /(^|\.)(apps\.apple\.com|apps\.microsoft\.com|play\.google\.com)\.?$/i, href);
    }
    assert.doesNotMatch(html, /<header|<script|<button|<form|http-equiv|class="(mnav|nav|ftr)|data-dl|data-reveal/);
  });

  test(`/legal/${slug}/ stays out of search and names the normal page as the original`, () => {
    const html = built(`legal/${slug}/index.html`);
    assert.match(html, /<meta name="robots" content="noindex,follow">/);
    assert.ok(hrefs(html).includes(`${site.url}/${slug}/`), 'canonical');
    assert.ok(html.includes(`<html lang="${site.lang}">`));
    assert.ok(!built('sitemap.xml').includes('/legal/'));
  });
}

test('a link to our own pages, GitHub or a store keeps only its words; terms and privacy lead to their plain copies', () => {
  const a = (href) => plainLinks(`<a href="${href}" rel="noopener">words</a>`);
  for (const href of ['/', '/access/#data', '/download/', `${site.url}/download/android/`, `${site.url}/get/android`, 'https://github.com/teydra/OpenAutark/releases', 'https://play.google.com/store/apps/details?id=x', 'https://apps.apple.com/app/x', 'https://apps.microsoft.com/detail/x']) assert.equal(a(href), 'words', href);
  assert.match(a('/privacy/#calendars'), /href="[^"]*\/legal\/privacy\/#calendars"/);
  assert.match(a(`${site.url}/terms/`), /href="[^"]*\/legal\/terms\/"/);
  for (const href of ['#rights', 'mailto:official@teydralab.com', 'https://docs.github.com/en/site-policy', 'https://myapps.microsoft.com']) assert.ok(a(href).includes(`href="${href}"`), href);
});
