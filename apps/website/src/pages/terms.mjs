import { page } from '../layout.mjs';
import { legalPlain } from '../legal-plain.mjs';
import { legalOperator } from './privacy.mjs';

// What the page is made of: /terms/ in the site's frame, /legal/terms/ without it (src/legal-plain.mjs).
const doc = { title: 'Terms', description: "The short terms for using Autark: open source under Apache 2.0, your accounts, agents acting for you, no warranty, the disclaimer for Microsoft, your legal rights.", body: () => `

<section class="phero"><div class="wrap">
  <nav class="phero__crumbs" aria-label="Breadcrumb"><a href="/">Autark</a><span>/</span><span>Terms</span></nav>
  <h1 data-reveal>Terms, <em>plainly.</em></h1>
  <p class="lead" data-reveal style="--d:1">Autark is free, open-source software. These terms apply when you use the Autark apps we publish, including when you connect a Microsoft account. They are short on purpose.</p>
  <p class="small muted" data-reveal style="--d:2">Last updated: 1 December 2026</p>
</div></section>

<section class="section">
  <div class="wrap">
    <div class="layout-doc">
      <nav class="toc" aria-label="On this page">
        <b>On this page</b>
        <a href="#who">Who offers Autark</a>
        <a href="#license">Open source</a>
        <a href="#accounts">Your accounts</a>
        <a href="#acting">Agents act for you</a>
        <a href="#warranty">No warranty</a>
        <a href="#microsoft">Microsoft</a>
        <a href="#rights">Your legal rights</a>
        <a href="#law">Applicable law</a>
        <a href="#changes">Changes</a>
      </nav>
      <div class="prose">
        <h2 id="who">Who offers Autark</h2>
        <p>Autark is made and published by Teydra Lab, operated by ${legalOperator} (<a href="https://openautark.com/impressum/" rel="noopener">imprint</a>). Contact: <a href="mailto:official@teydralab.com">official@teydralab.com</a>. These terms apply to the Autark apps for Windows, macOS, Linux and Android and iPhone as we publish them on this website and in our GitHub releases.</p>

        <h2 id="license">Open source</h2>
        <p>The source code is public under the <a href="https://www.apache.org/licenses/LICENSE-2.0" rel="noopener">Apache License 2.0</a> at <a href="https://github.com/teydra/OpenAutark" rel="noopener">github.com/teydra/OpenAutark</a>. Nothing in these terms takes away a right that licence gives you. Autark costs nothing; there is no account with us and no subscription.</p>

        <h2 id="accounts">Your accounts</h2>
        <p>Autark works through accounts you connect yourself: AI providers, mailboxes, calendars and others. Their providers&rsquo; terms apply to them, and you need the licence, plan or approval each one requires. For Outlook and Microsoft 365 you need your own Microsoft account and, for a work or school account, whatever approval your organisation requires; Autark does not replace a Microsoft licence. Use Autark lawfully and within the terms of the services you connect.</p>

        <h2 id="acting">Agents act for you</h2>
        <p>Your agents act in your name with the access you give them. With a connected calendar they can create, change and cancel meetings and answer invitations, and the people invited receive them. In Trust AI mode they work with your rights on this computer (<a href="/access/">Access and data</a>). Check what matters to you, and remove access you no longer want.</p>

        <h2 id="warranty">No warranty</h2>
        <p>Autark is given away free and comes as it is. We do not promise that it is free of errors, always available or fit for a particular purpose. We are liable only as set out under <a href="#rights">Your legal rights</a>.</p>

        <h2 id="microsoft">Microsoft</h2>
        <p>Autark is made by Teydra Lab, not by Microsoft. Microsoft does not provide, support or endorse it. Microsoft Corporation and its affiliates give no warranty of any kind for Autark, express, implied or statutory, and accept no liability for Autark or its use, including for direct, indirect, incidental, special and consequential damages.</p>
        <p>Microsoft, Microsoft 365, Outlook and Teams are trademarks of the Microsoft group of companies. Autark names them only to say which services it works with.</p>

        <h2 id="rights">Your legal rights</h2>
        <p>We are liable for damage we cause intentionally or by gross negligence, for injury to life, body or health, and under product liability law. For slight negligence we are otherwise liable only for breach of essential obligations (obligations that must be met for these terms to be performed at all and that you may rely on), and then only for the damage that was typical and foreseeable when you accepted these terms. In all other cases our liability for slight negligence is excluded. The disclaimer for Microsoft above has the same limits: it does not exclude liability that the law does not allow to be excluded. Rights you have as a consumer under mandatory law are not affected by these terms.</p>

        <h2 id="law">Applicable law</h2>
        <p>Austrian law applies, without its conflict-of-law rules and without the UN Convention on Contracts for the International Sale of Goods. If you are a consumer, you keep the protection of the mandatory law of the country you live in.</p>

        <h2 id="changes">Changes</h2>
        <p>When we change these terms, we change the date at the top of this page. A change applies to your use of Autark after it is published, not to what happened before.</p>
        <p>How Autark handles data, including the calendars you connect: <a href="/privacy/">Privacy</a>.</p>
      </div>
    </div>
  </div>
</section>
` };

export default function terms(rel) {
  return page({ slug: 'terms', rel, ...doc });
}
export const extra = () => legalPlain('terms', doc);
