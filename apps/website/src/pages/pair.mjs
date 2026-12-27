// Owns: /pair/, where a phone lands when it scans the QR code a device of a company shows (identity-sync P5: the code
// carries the company's Company ID or a person's My ID, as /pair/#<code>). It shows the code and the way in.
// On Android it also offers "Open in Autark" (an intent:// link to the app, falling back to the Android page),
// because without App Links (/.well-known/assetlinks.json at the host root) the scan lands here. On an iPhone the Camera
// opens this page in Safari: it says to type the code in the Autark app (Copy).
// Never: pairing itself; that happens in the Android app or the iPhone app.
import { site, stores } from '../config.mjs';
import { page, pageHero, platformRows, abs } from '../layout.mjs';
import { icon } from '../icons.mjs';
import { iphoneCodeNote } from '../data/install.mjs';

// applicationId in apps/android/app/build.gradle (release build).
const ANDROID_PACKAGE = 'com.teydralab.autark.android';

export default function pair(rel) {
  return page({
    slug: 'pair',
    rel,
    noindex: true,
    title: 'Connect your phone',
    description: `Connect your phone to your ${site.name} company with its Company ID or your My ID.`,
    body: (root) => `
${pageHero({
  root, crumb: 'Connect your phone',
  title: `Connect your <em>phone.</em>`,
  lead: `This QR code comes from a device of your company. Open ${site.name} on the phone and enter this code; both screens then show the same 4 digits, and someone accepts on a device of the company.`,
})}
<section class="section section--tight">
  <div class="wrap">
    <div class="pair" data-reveal>
      <span class="tiny muted">Company ID or My ID</span>
      <div class="pair__id" data-pair-id>Scan the QR code on the device again</div>
      <div class="btns">
        <a class="btn btn--ink btn--sm" data-pair-open data-package="${ANDROID_PACKAGE}" data-fallback="${abs('download/android')}" hidden>${icon('android')}<span>Open in ${site.name}</span></a>
        <button class="btn btn--ghost btn--sm" type="button" data-pair-copy hidden>${icon('check')}<span>Copy</span></button>
      </div>
      <p class="small" data-pair-ios hidden style="margin:16px 0 0">On an iPhone: open the ${site.name} app, tap <em>Enter a code instead</em> and type this code.${iphoneCodeNote && ` ${iphoneCodeNote}`}</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">No ${site.name} on this phone yet? Android: install the app. iPhone: get it on the <a href="${stores.apple}" rel="noopener">App Store</a>.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
