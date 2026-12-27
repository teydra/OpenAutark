// Owns: what the one field "Enter a code" accepts (identity-sync P5) – a Company ID or My ID, typed ("482 913 076") or as
// the QR's pair link (PAIR_LINK + the code, apps/desktop/src/shared/api/methods-phone.ts PHONE_PAIR_LINK; Android App
// Links open it here), its 9th digit the Luhn check digit of the first 8 so a typo is caught before anything is sent (the
// desktop's shared/company/codes.ts readCode, same words) – and the origin comparison for the local entrance
// (http://127.0.0.1:<port>); scanned(): what a QR or picture (pair/ scanner, photo strip) may carry. follows(): whether a pair link still opens "Enter ID";
// letLie(), lies(), taken(): the mark of those that opened nothing on an agents' screen.
// Never: persists what was typed, or takes a pair link of another host.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

public final class ConnectionAddress {
    /** Autark's own meeting server (apps/desktop/src/shared/model/relay.ts DEFAULT_RELAY). */
    public static final String DEFAULT_RELAY ="wss://telecoding-relay.onrender.com/autark";
    /** The QR a device of the company shows: this plus the code (B-084: the site openautark.com). */
    static final String PAIR_LINK = "https://openautark.com/pair/#";
    /** QR codes of PCs before B-084 (the old Meta Jarvis address, which now forwards to openautark.com). */
    static final String META_PAIR_LINK = "https://metajarvis.teydralab.com/autark/pair/#";
    /** The spelling before B-078's site page (no slash before #); older QR codes still carry it. */
    static final String OLD_PAIR_LINK = "https://metajarvis.teydralab.com/autark/pair#";

    /** The code a person's own device shows for a new device of theirs (My ID; the desktop's shared/person/scan-code.ts SCAN_START). It joins no company. */
    private static final String MY_ID_CODE = "https://openautark.com/my-id/#id1.";
    private static final String MY_ID_WORDS = "This code belongs to a My ID.";

    private ConnectionAddress() {}

    /** A Company ID or My ID: nine digits, spaces or dashes allowed ("482 913 076"), or the pair link that carries them; throws with a short sentence else. */
    public static String code(String text) {
        String value = text == null ? "" : text.trim();
        if (value.startsWith(MY_ID_CODE)) throw new IllegalArgumentException(MY_ID_WORDS);
        int hash = value.lastIndexOf('#');
        if (hash >= 0 && (value.contains("/pair/#") || value.contains("/pair#"))) value = value.substring(hash + 1);
        String digits = value.replaceAll("[\\s-]", "");
        if (!digits.matches("\\d+")) throw new IllegalArgumentException("Enter the 9-digit Company ID or My ID.");
        if (digits.length() != 9) throw new IllegalArgumentException("A code has 9 digits.");
        if (!Crypto.codeOk(digits)) throw new IllegalArgumentException("This code has a typo. Check the digits.");
        return digits;
    }

    /** The code of an opened pair link (App Links: https://openautark.com/pair/#<code>, or an older PC's), else null. */
    public static String fromLink(String url) {
        if (url == null || !(url.startsWith(PAIR_LINK) || url.startsWith(META_PAIR_LINK) || url.startsWith(OLD_PAIR_LINK))) return null;
        try { return code(url); } catch (IllegalArgumentException error) { return null; }
    }

    /**
     * Whether a pair link opens "Enter ID". One a person just opened always does. One a start finds in its task does once: after
     * an app update Android starts the task again with the link it began with, long after the phone was linked (2.1.145). One that
     * lies since an agents' screen (lies) does not, also on a phone in no company yet.
     */
    static boolean follows(boolean justOpened, int task, int lastTask, boolean linked, boolean lies) { return justOpened || !lies && (!linked || task != lastTask); }

    /** The mark of the links that opened nothing on an agents' screen, with `code` in it: their task, then their codes. Another link of the person's in the same task is none of them. */
    static String letLie(String mark, int task, String code) { return lies(mark, task, code) ? mark : (mark.startsWith(task + " ") ? mark : String.valueOf(task)) + " " + code; }

    /** Whether the mark holds this link of this task. */
    static boolean lies(String mark, int task, String code) { return mark.startsWith(task + " ") && mark.contains(" " + code); }

    /** The mark once the person opened that link themselves. */
    static String taken(String mark, String code) { return mark.replace(" " + code, ""); }

    /** A scanned QR's text: the pair link of this host, or the nine digits alone ("482 913 076"); anything else null. */
    public static String scanned(String text) {
        String value = text == null ? "" : text.trim();
        if (!value.matches("[\\d\\s-]+")) return fromLink(value);
        try { return code(value); } catch (IllegalArgumentException error) { return null; }
    }

    /** What to say of a QR that scanned() does not take: the sentence for the code of a My ID, else `other`. */
    public static String refused(String text, String other) { return text != null && text.trim().startsWith(MY_ID_CODE) ? MY_ID_WORDS : other; }

    static boolean sameOrigin(String origin, String url) {
        if (origin == null || url == null) return false;
        try { return origin.equals(origin(new URI(url))); }
        catch (URISyntaxException | IllegalArgumentException error) { return false; }
    }

    private static String origin(URI uri) throws URISyntaxException {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!(scheme.equals("https") || scheme.equals("http")) || uri.getHost() == null || uri.getRawUserInfo() != null
                || uri.getPort() == 0 || uri.getPort() > 65535) throw new URISyntaxException("", "web origin required");
        int port = uri.getPort() == (scheme.equals("https") ? 443 : 80) ? -1 : uri.getPort();
        return new URI(scheme, null, uri.getHost().toLowerCase(Locale.ROOT), port, null, null, null).toASCIIString();
    }
}
