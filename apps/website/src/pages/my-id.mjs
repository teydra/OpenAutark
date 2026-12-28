// Owns: /my-id/, where a phone's own camera lands when it scans the QR code of My ID instead of Autark doing it
// (apps/desktop/src/shared/person/scan-code.ts). The code is for the app alone, so this page only says how to scan it there.
// Never: reading, showing or passing on what stands behind the # of the address, or connecting a device.
import { site, stores } from '../config.mjs';
import { page, pageHero, platformRows } from '../layout.mjs';

export default function myId(rel) {
  return page({
    slug: 'my-id',
    rel,
    noindex: true,
    title: 'Scan My ID in the app',
    description: `Scan a My ID QR code in ${site.name} to link your own devices. This page does not connect them.`,
    body: (root) => `
${pageHero({
  root, crumb: 'My ID',
  title: `Scan this in <em>${site.name}.</em>`,
  lead: `Your camera opened this help page. It does not read the code or connect your devices. To continue, scan it inside ${site.name}.`,
})}
<section class="section section--tight">
  <div class="wrap">
    <div class="pair" data-reveal>
      <h2>On Android</h2>
      <ol>
        <li>On the phone you want to add, open ${site.name}. If you see the welcome screen, choose <em>Connect to my other device</em>. Otherwise, open the profile menu. Choose <em>No, connect it to my other device</em>, or, if a My ID is already set up, tap its gear and choose <em>Use another My ID</em>.</li>
        <li>Tap <em>Scan</em> and point the in-app camera at the original QR code.</li>
        <li>Enter the two numbers shown on the phone on the device that displayed the QR code.</li>
      </ol>
      <p class="small muted">If your Android app only offers <em>Enter ID</em>, it uses the older company connection. On your other device, open My ID and choose <em>iPhone or older Autark app</em> for that code, if the option appears. To join a different company, use that company's Company ID instead.</p>
      <h2>On iPhone</h2>
      <p>On your other device, open My ID and choose <em>iPhone or older Autark app</em>. Scan the QR code shown there inside the iPhone app, or enter its code there. That is a different code from the one that opened this page.</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">Need the app? <a href="${root}download/android/">Download for Android</a> or get it on the <a href="${stores.apple}" rel="noopener">App Store</a>.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
