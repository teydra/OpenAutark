// Owns: the pair link a person tapped while no WebView could show the pairing (3.1.59; host test WaitingLinkTest). The update
// that helps ends the app's process, or restarts the phone with a system update, and the saved state with it; the link waits here,
// in the app's private storage, and MainActivity follows it at the next start that can. It is kept a day, taken once, never logged.
// Never: which link is followed (ConnectionAddress.follows), or what else opened the app: a share or a notice is over by then.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.find.Qr;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class WaitingLink {
    static final long KEPT_MS = 24 * 60 * 60 * 1000L;
    private static final String KEY = "waitingLink";
    /** Nine digits, with the company's key when the link had it, or the whole text of a company's newer QR code. */
    private static final Pattern KEPT = Pattern.compile("((?:[A-Za-z0-9_-]{43}#)?\\d{9}|(?:" + Pattern.quote(Qr.COMPANY_START) + "|"
            + Pattern.quote(Qr.START) + ")[A-Za-z0-9_-]{91}\\.id) (\\d{1,18})");
    private final Companies.Store store;

    WaitingLink(Companies.Store store) { this.store = store; }

    /** Keeps the link's code (ConnectionAddress.fromLink); a newer one takes its place. */
    void keep(String code, long now) { store.put(KEY, code + " " + now); }

    /** The code that waits, or null; either way none waits afterwards. */
    String take(long now) {
        String kept = store.get(KEY);
        if (kept == null) return null;
        clear();
        Matcher parts = KEPT.matcher(kept);
        if (!parts.matches()) return null;
        long age = now - Long.parseLong(parts.group(2));
        return age >= 0 && age <= KEPT_MS ? parts.group(1) : null;
    }

    /** A link was followed: none waits any more. */
    void clear() { store.put(KEY, null); }
}
