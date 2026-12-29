// Owns: the host test of PlayLinks: which addresses of our own the edition from Google Play opens, which it answers with its page
// in Google Play, and that a foreign address is never touched, in every spelling a browser would understand.
// Never: Android, a request.
package com.teydralab.autark.android;

import com.teydralab.autark.android.PlayLinks.Way;

public final class PlayLinksTest {
    public static void main(String[] args) {
        // Every page of ours that offers a download, or that leads to one.
        for (String url : new String[] {
                "https://openautark.com", "https://openautark.com/", "http://openautark.com/", "https://www.openautark.com/", "HTTPS://OpenAutark.COM/Download/",
                "https://openautark.com/download/", "https://openautark.com/download/android/", "https://openautark.com/download/android?from=app", "https://openautark.com/features/",
                "https://openautark.com:443/download/", "https://openautark.com:8443/download/", "https://openautark.com./download/", "https://openautark.com../",
                "https://person@openautark.com/download/", "https://google.com:x@openautark.com/", "https://a@b@openautark.com/",
                "https://openautark.com?x=/terms/", "https://openautark.com#/terms/", "https://openautark.com/?u=https://openautark.com/meet/", "https://openautark.com/download/#terms",
                "https://openautark.com/%64ownload/", "https://openautark%2Ecom/download/", "https://%6Fpenautark.com/", "https://openautark\u3002com/", "https://\uFF4Fpenautark.com/",
                "https://openautark.com/terms/../download/", "https://openautark.com/terms/%2E%2E/download/", "https://openautark.com/terms%2F..%2Fdownload/", "https://openautark.com/meet/..",
                "https://openautark.com//download/", "https:\\\\openautark.com\\download\\", "https:/openautark.com/download/", "https:openautark.com/download/", "https:///openautark.com/",
                " https://openautark.com/download/ ", "https://open\nautark.com/", "ht\ttps://openautark.com/",
                "https://openautark.com/termsx/", "https://openautark.com/legal/", "https://openautark.com/legal/imprint/", "https://openautark.com/legal/terms/../../download/", "https://openautark.com/pairs/",
                "https://dl.openautark.com/autark.apk", "https://openautark.com/meet/other/", "https://openautark.com/legal/terms/download/",
                // The address before: it forwards to openautark.com, its front page links there.
                "https://metajarvis.teydralab.com/autark", "https://metajarvis.teydralab.com/autark/", "http://www.metajarvis.teydralab.com/Autark/download/", "https://metajarvis.teydralab.com/",
                // The repository: its front page, releases, files, API, archives, and the account that shows it first.
                "https://github.com/teydra/OpenAutark", "https://github.com/Teydra/openautark/", "https://github.com/teydra/OpenAutark.git", "https://github.com/teydra/OpenAutark#installing",
                "https://github.com/teydra/OpenAutark/releases/latest", "https://www.github.com/teydra/OpenAutark/releases/download/v1/autark.apk", "https://github.com//teydra//OpenAutark",
                "https://github.com/teydra/Open%41utark/issues", "https://github.com/other/x/../../teydra/OpenAutark", "https://github.com/teydra", "https://github.com/teydra/",
                "https://raw.githubusercontent.com/teydra/OpenAutark/main/README.md", "https://codeload.github.com/teydra/OpenAutark/zip/refs/heads/main", "https://api.github.com/repos/teydra/OpenAutark/releases" })
            is(url, Way.PLAY, null);

        // Terms and privacy: the plain twins, with the part after # and nothing else of the address.
        is("https://openautark.com/terms/", Way.OTHER, "https://openautark.com/legal/terms/");
        is("http://www.openautark.com/Terms", Way.OTHER, "https://openautark.com/legal/terms/");
        is("https://openautark.com/privacy/#meeting-server", Way.OTHER, "https://openautark.com/legal/privacy/#meeting-server");
        is("https://openautark.com/privacy?lang=de#a#b", Way.OTHER, "https://openautark.com/legal/privacy/#a#b");
        is("https://openautark.com/download/../privacy/", Way.OTHER, "https://openautark.com/legal/privacy/");
        is("https://metajarvis.teydralab.com/autark/privacy/", Way.OTHER, "https://openautark.com/legal/privacy/");
        for (String url : new String[] { "https://openautark.com/legal/terms/", "https://openautark.com/legal/privacy/#meeting-server", "https://openautark.com/meet/#abc-123", "https://openautark.com/meet" })
            is(url, Way.SAME, url);

        is("http://www.openautark.com/MEET/#abc", Way.OTHER, "https://openautark.com/meet/#abc");
        is("https://openautark.com/legal/privacy?extra#abc", Way.OTHER, "https://openautark.com/legal/privacy/#abc");

        // A pair link is for this app, in the one spelling it answers to; its web page would offer the downloads.
        String code = "482 913 076", link = "https://openautark.com/pair/#482913076";
        check(ConnectionAddress.fromLink(link) != null);
        is("https://openautark.com/pair/#482913076", Way.APP, link);
        is("http://www.openautark.com/pair#" + code, Way.APP, link);
        is("https://openautark.com/pair/#482%20913%20076", Way.APP, link);
        is("https://metajarvis.teydralab.com/autark/pair/#482913076", Way.APP, link);
        String newer = "https://openautark.com/pair/#id2.AgM0dQ-YvVn8_JRtpFqqvpM74VSktQlOHEq_QoZlBfPJfnSLL5VLZjCWfNjHwRHW838AAAAAAAAAAAAAAAAAAAAAAAA.id";
        is(newer, Way.APP, newer);
        is(newer.replace("#", "%23"), Way.APP, "https://openautark.com/pair");
        is(newer.replace(".id", ""), Way.APP, "https://openautark.com/pair");
        String keyed = "https://openautark.com/pair/#WyaWn9C-L7ucAZUUiwnbFwTvHgo2PjaOBZP0uCVx7yI#811926419"; // desktop/test/fixtures/same-number-companies.json
        is(keyed, Way.APP, keyed);
        is("https://openautark.com/pair/", Way.APP, "https://openautark.com/pair");
        is("https://openautark.com/pair/#482913077", Way.APP, "https://openautark.com/pair");

        // Everything foreign stays as it was written, also what only looks like ours.
        for (String url : new String[] {
                "https://example.com/download/app.apk", "HTTP://Example.com/%41?q=a b#c", "https://notopenautark.com/", "https://openautark.com.example.com/", "https://openautark.example/",
                "https://openautark.com@example.com/", "https://example.com/openautark.com/", "https://example.com/?to=https://openautark.com/", "https://example.com#@openautark.com",
                "https://teydralab.com/privacy/#google-user-data", "https://teydralab.com/", "https://github.com/teydrax/OpenAutark", "https://github.com/teydra/Other", "https://github.com/teydra/OpenAutark2",
                "https://github.com/someone/OpenAutark", "https://gist.github.com/teydra", "https://claude.ai/oauth/authorize?redirect=http://localhost:1/", "https://play.google.com/store/apps/details?id=com.teydralab.autark.android",
                "mailto:help@openautark.com", "tel:+43123", "", "https://", "https://%", "https://example.com/%zz" })
            is(url, Way.SAME, url);
        is(null, Way.SAME, null);
        System.out.println("PlayLinksTest OK");
    }

    private static void is(String url, Way way, String address) {
        PlayLinks.Answer answer = PlayLinks.of(url);
        if (answer.way != way || (address == null ? answer.address != null : !address.equals(answer.address)))
            throw new AssertionError(url + " → " + answer.way + " " + answer.address + ", expected " + way + " " + address);
    }

    private static void check(boolean condition) { if (!condition) throw new AssertionError("PlayLinksTest failed"); }
}
