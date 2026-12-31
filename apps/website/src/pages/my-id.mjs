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
        <li>On the phone you want to add, open ${site.name}. On <em>Who uses this device?</em>, choose <em>Connect with My ID</em>. If you’re adding another user to a phone already set up, open the profile menu and tap <em>+</em> to find that choice.</li>
        <li>Tap <em>Scan</em> and point the in-app camera at the original QR code.</li>
        <li>If the phone shows numbers, type them on the device that displayed the QR code.</li>
        <li>On the phone, pick a company under <em>On your other devices</em> and tap <em>Add to this device</em>. You can also stop after linking the user.</li>
      </ol>
      <p class="small muted">To change the current user’s My ID instead of adding another user, open the profile menu on the phone. If it already shows a My ID, tap the gear and choose <em>Use another My ID</em>. Then choose <em>No, connect it to my other device</em> and scan inside the app.</p>
      <p class="small muted"><em>Enter ID</em> on the company connection screen takes a company code, not the My ID that opened this page. If you have an older Android app, use <em>iPhone or older Autark app</em> on the other device to get the code for the company there. To join someone else’s company, use its Company ID.</p>
      <h2>On iPhone</h2>
      <p>On a device with the company open, open the profile menu and choose <em>iPhone or older Autark app</em> (if it isn’t there, tap the small QR code beside your name first). In the iPhone app, choose <em>Scan QR code</em> for the QR code shown there, or <em>Enter a code instead</em> for its digits. Enter the code the iPhone shows on a device of that company and accept the request. This connects the iPhone to that company, not to all your devices.</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">Need the app? <a href="${root}download/android/">Download for Android</a> or get it on the <a href="${stores.apple}" rel="noopener">App Store</a>.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
