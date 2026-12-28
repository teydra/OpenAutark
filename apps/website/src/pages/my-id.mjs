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
    description: `The QR code of My ID connects your own devices. Scan it in ${site.name}, not with the camera app.`,
    body: (root) => `
${pageHero({
  root, crumb: 'My ID',
  title: `Scan this in <em>${site.name}.</em>`,
  lead: `This QR code connects a new phone to your My ID. Your camera app can’t do that, but ${site.name} on the new phone can.`,
})}
<section class="section section--tight">
  <div class="wrap">
    <div class="pair" data-reveal>
      <p>1. Open ${site.name} on the new Android phone and tap your profile picture or initials to open the profile menu.</p>
      <p>2. Choose <em>No, connect it to my other device</em>, then <em>Scan</em>. Does the phone show another My ID already? Tap the gear and <em>Use another My ID</em> first.</p>
      <p>3. Scan the QR code again. The phone shows two numbers: type them on the device you already have.</p>
      <p class="small muted">No company on this phone yet? Join your first company with its Company ID. If you are in that company already, type your name as it stands there under <em>Create new account</em> and tap <em>I'm already in this company</em>. After that, My ID is in the profile menu.</p>
      <p class="small muted">No My ID in the profile menu? Update ${site.name} on this phone and on the PC your company runs on. On an iPhone, open My ID on your other device, choose <em>iPhone or older Autark app</em> and scan the code shown there.</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">No ${site.name} on this phone yet? Android: install the app. iPhone: get it on the <a href="${stores.apple}" rel="noopener">App Store</a>.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
