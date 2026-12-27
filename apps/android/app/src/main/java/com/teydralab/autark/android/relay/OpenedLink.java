// Owns: the pairing link another app opened this one with (MainActivity.follow → PairScreens' "Enter ID"): it fills in the
// nine digits and brings its company's key along, marked as opened: it narrows the search, and the phone shows eight digits as
// after typed ones (PairTarget.opened). While that key is held the screen says so (LINE); other digits drop it for
// good. Not for a code scanned inside the app and not for "Add to this phone". Plain Java, tested on the host.
// Never: pairs, or keeps a key the person no longer sees.
package com.teydralab.autark.android.relay;

public final class OpenedLink {
    public static final String LINE = "A link filled this in. Go on only if it came from your own company.";
    private PairTarget target;

    /** `text`: what the link says (ConnectionAddress); null: no link was opened. */
    public OpenedLink(String text) {
        PairTarget read = null;
        try { if (text != null) read = PairTarget.of(text); } catch (IllegalArgumentException unreadable) { /* the digits in the field alone */ }
        target = read == null ? null : read.opened();
    }

    /** The field still shows the link's digits and the link named its company's key: the screen says so. */
    public boolean held() { return target != null && target.companyKey != null; }

    /** What the field shows now: other digits than the link's are the person's own. */
    public void changed(String field) {
        if (target != null && !target.digits.equals(field.replaceAll("[^0-9]", ""))) target = null;
    }

    /** The link as it came, its key with it, while the field shows its digits; else the digits alone. What waits for the person is kept as this. */
    public String link(String digits) { return held() && target.digits.equals(digits) ? target.companyKey + "#" + digits : digits; }

    /** What Connect goes with: the link's digits and key, marked as opened, or the typed ID alone. */
    public String go(String id) { return target != null && target.digits.equals(id) ? target.text() : id; }
}
