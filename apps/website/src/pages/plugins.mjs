// Owns: /plugins/: what a plugin is, having one made, installing one, what it can access, listing one, how far to trust it;
// and /plugins/build/, the guide docs/PLUGINS.md as a page.
// Never: a claim that a plugin was checked, a rule of the store in full (the README of the store's repository has them), or
// the guide's own words.
import { readFileSync } from 'node:fs';
import { site } from '../config.mjs';
import { guide } from '../markdown.mjs';
import { esc, page, pageHero } from '../layout.mjs';
import { icon } from '../icons.mjs';

const STORE = 'https://github.com/teydra/autark-plugins';

// [id, label in the table of contents, heading in the text]
const sections = [
  ['what', 'What a plugin is', 'What a plugin is'],
  ['make', 'Have one made', 'Have one made for you'],
  ['install', 'Install one', 'Install one from the store'],
  ['access', 'What it can access', 'What a plugin can access'],
  ['trust', 'Is it safe?', 'Is it safe?'],
  ['list', 'Share yours', 'Put yours into the store'],
  ['report', 'Report one', 'Report a plugin'],
];
const h2 = (id, style = '') => `<h2 id="${id}"${style}>${sections.find((s) => s[0] === id)[2]}</h2>`;

const kinds = [
  ['sun', 'A dashboard', 'A page of your own behind the first icon of the bar: your day, your numbers, your open tasks. It shows on your PC and your phone.'],
  ['spark', 'A new tool', 'Something your agents could not do before, such as asking a service you use or working with a special kind of file.'],
  ['bolt', 'An answer to what happens', 'It starts by itself when something happens in Autark, for example when a task is done or a message comes in.'],
];

/** /plugins/build/: for people who write a plugin. Its text is docs/PLUGINS.md of the repository. */
export function subpages(rel) {
  const text = guide(readFileSync(new URL('../../../../docs/PLUGINS.md', import.meta.url), 'utf8'));
  const slug = 'plugins/build';
  const html = page({
    slug,
    rel,
    title: 'Build a plugin',
    trail: [['Plugins', 'plugins']],
    description: `For people who build a plugin for ${site.name}: which of its systems a dashboard and a program can reach, from chats and tasks to tools for agents and the calls for each.`,
    body: (root) => `
${pageHero({
  root,
  crumb: 'Build a plugin',
  trail: [['Plugins', 'plugins']],
  title: 'Everything a plugin <em>can reach.</em>',
  lead: `For people who build a plugin for ${site.name}, by hand or together with an AI: each system, what a plugin can do with it, and the calls for it.`,
  actions: `<a class="btn btn--ink btn--lg" href="#where-to-start">Where to start</a><a class="btn btn--ghost btn--lg" href="${root}plugins/#make">Have one made</a>`,
})}

<section class="section section--tight">
  <div class="wrap layout-doc">
    <nav class="toc" aria-label="On this page"><b>On this page</b>${text.headings.map(({ level, id, text: words }) => `<a href="#${id}"${level > 2 ? ' class="toc__sub"' : ''}>${esc(words)}</a>`).join('')}</nav>
    <div style="min-width:0">
      <div class="prose">
${text.html}
      </div>
      <div class="btns" style="margin-top:56px">
        <a class="btn btn--ink btn--lg" href="${root}plugins/#list">Share your plugin${icon('arrow', 'ic--move')}</a>
        <a class="btn btn--ghost btn--lg" href="${root}plugins/#trust">Is it safe?</a>
      </div>
    </div>
  </div>
</section>`,
  });
  return [{ slug, html }];
}

export default function (rel) {
  return page({
    slug: 'plugins',
    rel,
    title: 'Plugins',
    description: `Plugins add dashboards, tools and automations to ${site.name}. How to have an AI build one for you, install one from the store, see what it can access, and share your own.`,
    body: (root) => `
${pageHero({
  root,
  crumb: 'Plugins',
  title: 'Say what is missing. <em>Have it built.</em>',
  lead: `A plugin adds something to ${site.name}: a dashboard, a tool, an answer to something that happens. Your AI can build one for you, and you can install plugins other people made. You need no programming for either.`,
  actions: `<a class="btn btn--ink btn--lg" href="#make">Have one made</a><a class="btn btn--ghost btn--lg" href="#trust">Is it safe?</a>`,
})}

<section class="section section--tight">
  <div class="wrap layout-doc">
    <nav class="toc" aria-label="On this page"><b>On this page</b>${sections.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}</nav>

    <div style="min-width:0">
      <div class="prose">
        ${h2('what')}
        <p>A plugin is a folder of files on your PC. ${site.name} finds it there and uses it. One plugin can be any of these, or all of them:</p>
      </div>

      <div class="cards" style="margin-top:32px">
        ${kinds.map(([ic, h, p], i) => `<article class="pcard" data-reveal style="--d:${i}">${icon(ic)}<h3>${h}</h3><p>${p}</p></article>`).join('')}
      </div>

      <div class="prose" style="margin-top:32px">
        ${h2('make', ' style="margin-top:64px"')}
        <p>Tell an agent in ${site.name} what you want to see or have done, in your own words:</p>
        <blockquote><p>Build me a dashboard that shows my appointments today and the three tasks that matter most.</p></blockquote>
        <p>The agent writes the files. Your first dashboard shows by itself behind the first icon of the bar. Then say what to change: “bigger”, “leave out the weekend”, “add the weather”.</p>
        <p>In Secure mode, a plugin with a program of its own waits for your yes in Settings › Plugins before it runs.</p>
        <p>Do you write code, or want to know what is possible? <a href="${root}plugins/build/">Everything a plugin can reach</a>.</p>

        ${h2('install')}
        <ol>
          <li>Open Settings › Plugins and go to “Search the store”. The newest plugins stand there, and you can say what one should do.</li>
          <li>Pick a plugin and press “Install”. Nothing is installed yet: ${site.name} first shows what the plugin can access and who wrote it.</li>
          <li>If it has a program or uses the internet, you tick that you agree to this. Then press “Install” again.</li>
        </ol>
        <p>You can also ask an agent. In Trust AI mode it can install a plugin for you. In Secure mode it can only give you the link, and the click is yours.</p>
        <p><strong>Updates</strong> never install themselves. ${site.name} shows that there is a new version, what it can access that the old one could not, and a link to what changed.</p>

        ${h2('access')}
        <p>That depends on what is in its folder. ${site.name} tells you before you install:</p>
        <dl class="kv" style="margin-top:20px">
          <dt>A dashboard</dt><dd>It can read what is in ${site.name}: every chat you can see, with its messages and files, tasks, appointments, team, notes and skills, what your agents are doing, how much of your AI plans is left, and what your PC and ${site.name}’s folder on it are called. On its own, the page can’t change any of it or write as you.</dd>
          <dt>A dashboard that uses the internet</dt><dd>It also loads from websites and can send out what it reads. One that asks for no internet could still do so: a click in it can open a website.</dd>
          <dt>A program</dt><dd>It can do everything on your PC that you can: open, change and delete your files, also the ones with ${site.name}’s sign-ins, and reach the internet and the other devices in your home network. It can read all of ${site.name}, in every company on your PC, and send it out. It can write in chats and make tasks for you and your agents, whose work on them uses up your AI plan.</dd>
        </dl>

        ${h2('trust')}
        <p><strong>We can’t promise that, for any plugin.</strong> Nobody at Teydra Lab reads the code of the plugins in the store, and no AI does. A program compares each folder with the store’s rules: names, sizes, the form of the files. It does not look at what the code does.</p>
        <div class="callout">${icon('bolt')}<p><strong>A plugin with a program is a program on your PC.</strong> There is no sandbox around it. Add only plugins you trust.</p></div>
        <p>What can help you decide:</p>
        <ul>
          <li><strong>The author.</strong> Every plugin shows the GitHub account it comes from. Do you know them, or somebody who does?</li>
          <li><strong>The code.</strong> It is public, and each plugin links to exactly the files you would get. You can ask an agent to read them and tell you what they do. It can miss something.</li>
          <li><strong>Time.</strong> A new version is offered 7 days after the store first saw it. That helps when somebody finds a bad one within these days, and only then. A plugin’s first version has no such wait.</li>
          <li><strong>Not the numbers.</strong> Installs and stars are not checked, and anybody can make them up.</li>
        </ul>
        <p>Teydra Lab can take a plugin out of the store. ${site.name} looks for this once a day while it runs. It then switches the plugin off on your PC and sends you a notice that says why. It cannot undo what the plugin did before.</p>

        ${h2('list')}
        <p>Tell your agent: “Put my plugin into the store.” You need a GitHub account of your own that is at least 30 days old. Before anything goes out, know this: all files of the plugin become public under your GitHub name, and others can copy them for good.</p>
        <p>By hand it is one small file. If your plugin lies in the public repository <code>maria-k/tea-timer</code>, you add <code>plugins/maria-k.tea-timer.json</code> to <a href="${STORE}" rel="noopener">the store’s repository</a> with a pull request:</p>
        <pre class="code"><code>{ "repo": "maria-k/tea-timer", "path": "" }</code></pre>
        <p>A program answers within minutes: listed, or what to change. New versions need no request. You push them to your repository, and people are offered them 7 days later. <a href="${STORE}#readme" rel="noopener">All rules, and how to take a version back or leave</a>.</p>

        ${h2('report')}
        <p>A plugin does harm, does not work or pretends to be somebody else’s? First press “Pause” beside it in Settings › Plugins. Then <a href="${STORE}/issues" rel="noopener">open an issue</a> with its name and what you saw. Everybody can read it, so leave out passwords and personal data. What should not be public, <a href="https://teydralab.com/kontakt" rel="noopener">write to us directly</a>.</p>
      </div>

      <div class="btns" style="margin-top:56px">
        <a class="btn btn--ink btn--lg" href="${STORE}" rel="noopener">The store on GitHub${icon('external')}</a>
        <a class="btn btn--ghost btn--lg" href="${root}access/">Access and data${icon('arrow', 'ic--move')}</a>
      </div>
    </div>
  </div>
</section>`,
  });
}
