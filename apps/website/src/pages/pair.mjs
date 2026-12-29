// Owns: /pair/, where a phone lands when it scans the QR code a device of a company shows (identity-sync P5: the code
// carries the company's key and its Company ID or a person's My ID, as /pair/#<key>#<code>; of an older PC the code
// alone). It shows the code and the way in; Copy takes its nine digits, which the code field of every app accepts.
// On Android it also offers "Open in Autark" (an intent:// link to the app, falling back to the Android page),
// because without App Links (/.well-known/assetlinks.json at the host root) the scan lands here. On an iPhone the Camera
// opens this page in Safari: type or paste the ID shown here in the app. The company's key goes along where the link itself is opened.
// The newer code of a company (/pair/#id2.…; desktop shared/link/find/links.ts) names no ID and needs no digits: site.js shows
// the way for it (data-pair-new) in place of the ID's. The iPhone app does not read it yet and takes the Company ID.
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
  lead: `This adds your phone to a company in ${site.name}.`,
})}
<section class="section section--tight">
  <div class="wrap">
    <div class="pair" data-reveal>
      <span class="tiny muted" data-pair-label>Company ID or My ID</span>
      <div class="pair__id" data-pair-id>Scan the QR code on the device again</div>
      <div class="btns">
        <a class="btn btn--ink btn--sm" data-pair-open data-package="${ANDROID_PACKAGE}" data-fallback="${abs('download/android')}" hidden>${icon('android')}<span>Open in ${site.name}</span></a>
        <button class="btn btn--ghost btn--sm" type="button" data-pair-copy hidden>${icon('check')}<span>Copy</span></button>
      </div>
      <p class="small" data-pair-steps style="margin:16px 0 0">Open ${site.name} on your phone, enter the 9-digit ID above if it isn’t filled in, then tap Connect. On the device that is already in the company, type all the digits your phone shows and choose Accept. If asked to try again, type all of them again.</p>
      <p class="small" data-pair-new hidden style="margin:16px 0 0">On Android: tap <em>Open in ${site.name}</em>. Someone who is already in the company then chooses <em>Accept</em>. On an iPhone: open the ${site.name} app, tap <em>Enter a code instead</em> and type the 9-digit Company ID shown with the QR code.</p>
      <p class="small" data-pair-ios hidden style="margin:16px 0 0">On an iPhone: open the ${site.name} app, tap <em>Enter a code instead</em> and type the 9-digit ID above.${iphoneCodeNote && ` ${iphoneCodeNote}`}</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">No ${site.name} on this phone yet? Android: install the app. iPhone: get it on the <a href="${stores.apple}" rel="noopener">App Store</a>.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
