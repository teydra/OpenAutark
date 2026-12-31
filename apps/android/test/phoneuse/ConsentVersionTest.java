// Owns: executable checks that an agreement to the phone-use disclosure stored at an older version no longer counts (0.3.53:
// the app keeps arriving notifications in memory, so the old yes to "nothing is read in the background" must be asked again),
// that one stored at this version does, and that the existing flow asks again by itself on a mismatch.
// Never: claims the screen shows (that needs a phone).
package com.teydralab.autark.android.phoneuse;

public final class ConsentVersionTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
        check(ConsentRule.VERSION == 2);
        check(!ConsentRule.counts(0)); // never agreed
        check(!ConsentRule.counts(1)); // agreed to "nothing is read in the background": no longer counts
        check(ConsentRule.counts(2));  // agreed to the 0.3.53 wording
        check(ConsentRule.counts(3));  // a newer build's yes is not thrown away by a downgrade
        String base = System.getProperty("autark.android") + "/app/src/main/java/com/teydralab/autark/android/phoneuse/";
        String consent = read(base + "UseConsent.java");
        // the stored number is judged by the rule, and agreeing stores this version
        check(consent.contains("static final int VERSION = ConsentRule.VERSION;"));
        check(consent.contains("return ConsentRule.counts(preferences(context).getInt(KEY, 0));"));
        check(consent.contains("putInt(KEY, VERSION)"));
        // the flow that asks again: a service that connects without a counting agreement opens the disclosure; there "Agree"
        // stores the yes and "Not now" switches phone use off
        String service = read(base + "UseService.java");
        int connected = service.indexOf("if (!UseConsent.agreed(this))");
        check(connected > 0 && service.substring(connected, connected + 200).contains("new Intent(this, UseDisclosure.class)"));
        String disclosure = read(base + "UseDisclosure.java");
        check(disclosure.contains("UseConsent.agree(this);"));
        check(disclosure.contains("if (!UseConsent.agreed(this)) UseService.turnOff(); finish();"));
        // the wording the person agrees to names what is kept
        check(DisclosureText.body().toLowerCase().contains("notification"));
        System.out.println("ConsentVersionTest ok (" + assertions + " checks)");
    }

    private static String read(String path) throws java.io.IOException {
        return new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(path)), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static void check(boolean condition) {
        assertions++;
        if (!condition) throw new AssertionError("ConsentVersionTest check " + assertions + " failed");
    }
}
