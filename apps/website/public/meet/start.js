// Which guest page a meeting link opens. A link whose code begins with 2- comes from a host that speaks only the direct
// connection (Autark 0.3.77-beta.6 and later): it goes to ./2/, built from the app's source. Every other link comes from an
// older host and gets the page beside this file: the finished page of 0.3.77-beta.5, kept as it was and not edited here.
// Once no older host is left, that page goes, and ./2/ takes this place.
// The mark stands behind the # and not in the path: Autark from Google Play opens only /meet/ itself (PlayLinks.java).
if (location.hash.startsWith('#2-')) location.replace('./2/' + location.hash);
else void import('./ui/meeting/guest-page.js');
