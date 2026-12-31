import { site, release } from '../config.mjs';
import { page, pageHero, esc } from '../layout.mjs';
import { icon } from '../icons.mjs';

// The release text has no heading marks: a short line right above a list names its group ("Fixed", "Please read before you update").
const withHeadings = (html) => html.replace(/<p>([^<]{1,45})<\/p>(?=\s*<ul>)/g, '<h3>$1</h3>');

export default function changelog(rel) {
  const list = rel.history || [];
  return page({
    slug: 'changelog',
    rel,
    title: 'Changelog',
    description: `Every public release of ${site.name}: versions, dates, what changed and the download files. Current version ${rel.windows.version}.`,
    body: (root) => `
${pageHero({ root, crumb: 'Changelog', title: 'Every release, <em>in the open.</em>', lead: `${site.name} ships often. Each release lists what changed and how it was checked. The changelog starts with 0.3.3, the first release in OpenAutark.`, actions: `<a class="btn btn--ghost btn--lg" href="${site.url}/download/" rel="noopener">${icon('github')}All downloads</a><a class="btn btn--ghost btn--lg" href="${root}changelog/feed.xml">RSS feed</a>` })}
<section class="section section--tight">
  <div class="wrap">
    ${list.length ? list.map((r, i) => `
    <article class="release" id="${esc(r.tag)}">
      <div class="release__v">${esc(r.version)}${i === 0 ? ' <span class="pill pill--available" style="vertical-align:middle">Latest</span>' : ''}<small>${esc(r.date)}</small></div>
      <div class="release__body">
        <h2 class="h4">${esc(r.title)}</h2>
        <div class="prose" style="font-size:15.5px">${withHeadings(r.summary)}</div>
        <div class="release__files">${r.assets.map(({ href, label }) => href ? `<a href="${esc(href)}">${esc(label)}</a>` : `<span>${esc(label)}</span>`).join('')}</div>
      </div>
    </article>`).join('') : `<p class="lead">The release list could not be loaded while this page was built. <a href="${release.releasesUrl}" rel="noopener">See every release on GitHub</a>.</p>`}
  </div>
</section>`,
  });
}

export function extra(rel) {
  const list = (rel.history || []).flatMap((release) => release.rss ? [{ tag: release.tag, ...release.rss }] : []);
  const x = (s) => esc(s);
  const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>${x(site.name)} releases</title>
<link>${site.url}/changelog/</link>
<atom:link href="${site.url}/changelog/feed.xml" rel="self" type="application/rss+xml"/>
<description>New versions of ${x(site.name)}, your own AI company on your own computer.</description>
<language>en</language>
${list.map((r) => `<item><title>${x(r.title)}</title><link>${x(r.link)}</link><guid isPermaLink="false">${x(r.tag)}</guid><pubDate>${new Date(r.published).toUTCString()}</pubDate><description>${x(r.description)}</description></item>`).join('\n')}
</channel>
</rss>
`;
  return { 'changelog/feed.xml': feed };
}
