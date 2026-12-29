// Which guest page a meeting link opens; the mark behind the # says it.
//   3-  to ./3/, built from the app's source: guest and host find each other over public relays, without a server of ours.
//   2-  to ./2/, the finished page for hosts of 0.3.77-beta.6 and later that sign in at our server. Not edited here.
//   any other link comes from an even older host and gets the page beside this file, the finished one of 0.3.77-beta.5.
// PR 13 (our server's switch-off) deletes both older pages: ./2/ whole, ./index.html's own ui/, shared/, vendor/, icons and app.css,
// and the two lines above; apps/desktop/test/e2e/meeting-guest-links.test.mjs and test/site.test.mjs name what goes with them.
// The mark stands behind the # and not in the path: Autark from Google Play opens only /meet/ itself (PlayLinks.java).
const mark = /^#([23])-/.exec(location.hash)?.[1];
if (mark) location.replace('./' + mark + '/' + location.hash);
else void import('./ui/meeting/guest-page.js');
