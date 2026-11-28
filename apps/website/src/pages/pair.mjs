// Owns: /pair/, where a phone lands when it scans the QR code a PC shows for connecting a phone
// (the code carries only the PC's Remote ID, as /pair/#<id>). It shows the ID and the way in.
// On Android it also offers "Open in Autark" (an intent:// link to the app, falling back to the Android page),
// because without App Links (/.well-known/assetlinks.json at the host root) the scan lands here. On an iPhone it says
// that the iPhone app is on its way.
// Never: pairing itself; that happens in the Android app.
import { site } from '../config.mjs';
import { page, pageHero, platformRows, abs } from '../layout.mjs';
import { icon } from '../icons.mjs';

// applicationId in apps/android/app/build.gradle (release build).
const ANDROID_PACKAGE = 'com.teydralab.autark.android';

export default function pair(rel) {
  return page({
    slug: 'pair',
    rel,
    noindex: true,
    title: 'Connect your phone',
    description: `Connect your phone to your ${site.name} company with your PC's Remote ID.`,
    body: (root) => `
${pageHero({
  root, crumb: 'Connect your phone',
  title: `Connect your <em>phone.</em>`,
  lead: `This QR code comes from your PC. Open ${site.name} on the phone and type this Remote ID; both screens then show the same code, and you accept on the PC.`,
})}
<section class="section section--tight">
  <div class="wrap">
    <div class="pair" data-reveal>
      <span class="tiny muted">Remote ID</span>
      <div class="pair__id" data-pair-id>Scan the code on your PC again</div>
      <div class="btns">
        <a class="btn btn--ink btn--sm" data-pair-open data-package="${ANDROID_PACKAGE}" data-fallback="${abs('download/android')}" hidden>${icon('android')}<span>Open in ${site.name}</span></a>
        <button class="btn btn--ghost btn--sm" type="button" data-pair-copy hidden>${icon('check')}<span>Copy</span></button>
      </div>
      <p class="small" data-pair-ios hidden style="margin:16px 0 0">On an iPhone: the ${site.name} app for iPhone is on its way and not available yet.</p>
    </div>
    <p class="small muted" style="margin:28px 0 40px">No ${site.name} on this phone yet? Android: install the app. iPhone: the app is on its way.</p>
    ${platformRows(root)}
  </div>
</section>`,
  });
}
