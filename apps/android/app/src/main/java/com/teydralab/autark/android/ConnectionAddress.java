// Owns: what the one field "Enter a code" accepts (identity-sync P5) – a join code (relay/Invite), the newer QR code of a
// company's PC (PairTarget.QR), and a Company ID or My ID, typed ("482 913 076") or as
// the QR's pair link (PAIR_LINK + "<company key>#<code>", of older PCs the code alone, apps/desktop/src/shared/api/methods-phone.ts
// PHONE_PAIR_LINK; Android App Links open it here) – handed on as relay/PairTarget's text, so the key stays with the digits –, its 9th digit the Luhn check digit of the first 8 so a typo is caught before anything is sent (the
// desktop's shared/company/codes.ts readCode, same words) – and the origin comparison for the local entrance
// (http://127.0.0.1:<port>); scanned(): what a QR or picture (pair/ scanner, photo strip) may carry. follows(): whether a pair link still opens "Enter ID";
// letLie(), lies(), taken(): the mark of those that opened nothing on an agents' screen.
// Never: persists what was typed, takes a pair link of another host, or reads a link whose key part is damaged as digits alone.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Invite;
import com.teydralab.autark.android.relay.PairTarget;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Qr;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ConnectionAddress {
    /** Autark's own meeting server (apps/desktop/src/shared/model/relay.ts DEFAULT_RELAY). */
    public static final String DEFAULT_RELAY ="wss://telecoding-relay.onrender.com/autark";
    /** The QR a device of the company shows: this plus "<company key>#<code>", of an older PC the code (B-084: the site openautark.com). */
    static final String PAIR_LINK = "https://openautark.com/pair/#";
    /** QR codes of PCs before B-084 (the old Meta Jarvis address, which now forwards to openautark.com). */
    static final String META_PAIR_LINK = "https://metajarvis.teydralab.com/autark/pair/#";
    /** The spelling before B-078's site page (no slash before #); older QR codes still carry it. */
    static final String OLD_PAIR_LINK = "https://metajarvis.teydralab.com/autark/pair#";

    /** The code a person's own device shows for a new device of theirs (My ID; the desktop's shared/person/scan-code.ts SCAN_START). It joins no company. */
    private static final String MY_ID_CODE = "https://openautark.com/my-id/#id1.";
    public static final String MY_ID_WORDS = "This code belongs to a My ID.";

    /** A web address as it stands in a message: up to the next space or line, without the full stop or bracket behind it. */
    private static final Pattern ADDRESS = Pattern.compile("(?i)https?://[^\\s\\p{Z}]*[a-z0-9]");

    /** A number as a person writes it: the digits 0-9 (\d is every script's on a phone) with spaces, dashes and the invisible marks some
     *  apps copy along, or nine of them in threes with full stops; an IP address, a date and most amounts have those elsewhere. */
    private static final Pattern NUMBER = Pattern.compile("[0-9\\s\\p{Z}\\p{Pd}\\p{Cf}]*|[0-9]{3}\\.[0-9]{3}\\.[0-9]{3}");

    private ConnectionAddress() {}

    /** A Company ID or My ID: nine digits, spaces or dashes allowed ("482 913 076"), or the pair link that carries them, with
     *  the company's key when the link has it; or a company's QR link or a join code (all as PairTarget's text). Throws with a short
     *  sentence else. */
    public static String code(String text) {
        String value = plain(text);
        if (isMyId(value)) throw new IllegalArgumentException(MY_ID_WORDS);
        int link = value.indexOf("/pair/#"), old = value.indexOf("/pair#");
        if (Invite.looksLikeOne(value) || link < 0 && old < 0) return PairTarget.of(value).text();
        String rest = value.substring(link >= 0 ? link + "/pair/#".length() : old + "/pair#".length());
        if (!rest.contains("#") && !rest.matches("[\\d\\s-]*")) throw new IllegalArgumentException(PairTarget.INCOMPLETE);
        return PairTarget.of(rest).text();
    }

    /** What code() gave as a person reads it: the nine digits without the key; "" for a QR code or a join code. */
    public static String digits(String code) { return whole(code) ? "" : code.substring(code.lastIndexOf('#') + 1); }

    /** Whether what code() gave says by itself which device is meant, so nothing is left to type or compare. */
    public static boolean whole(String code) { return code.startsWith(PairTarget.QR) || Invite.looksLikeOne(code); }

    /** What to say to a link of this host for a company, or to a join code, that is not all there; null for everything else. */
    public static String incomplete(String text) {
        if (!ours(plain(text)) && !Invite.looksLikeOne(text)) return null;
        try { code(text); return null; }
        catch (IllegalArgumentException error) { return PairTarget.INCOMPLETE.equals(error.getMessage()) || Invite.INCOMPLETE.equals(error.getMessage()) ? error.getMessage() : null; }
    }

    /** A code that adds a device or a friend, of an older device or a newer one (relay/find/Qr); a company's is none. */
    private static boolean isMyId(String value) {
        if (value.startsWith(MY_ID_CODE)) return true;
        Qr code = Qr.read(value);
        return code != null && !code.want.equals(ProofV2.COMPANY);
    }

    /** Some apps hand a link on with its # written as %23. */
    private static String plain(String text) { return text == null ? "" : text.trim().replace("%23", "#"); }

    private static boolean ours(String url) { return url.startsWith(PAIR_LINK) || url.startsWith(PairTarget.QR) || url.startsWith(META_PAIR_LINK) || url.startsWith(OLD_PAIR_LINK); }

    /** The code of an opened pair link (App Links: https://openautark.com/pair/#<key>#<code>, or an older PC's without the key) or of
     *  the newer QR link of a company, else null. */
    public static String fromLink(String url) {
        if (!ours(plain(url))) return null;
        try { return code(url); } catch (IllegalArgumentException error) { return null; }
    }

    /** The digits of a pasted number, nine at most ("" when it has none); null for any other text. Around the number everything that is no
     *  letter, no digit and no plus sign is left out: "(482 913 076)." is one, "My ID: 482 913 076" and "+43 660 123" are not. */
    public static String number(String piece) {
        int from = 0, to = piece.length();
        while (from < to && !counts(piece.codePointAt(from))) from += Character.charCount(piece.codePointAt(from));
        while (to > from && !counts(piece.codePointBefore(to))) to -= Character.charCount(piece.codePointBefore(to));
        String inner = piece.substring(from, to);
        if (!NUMBER.matcher(inner).matches()) return null;
        String digits = inner.replaceAll("[^0-9]", "");
        return digits.length() > 9 ? null : digits;
    }

    /** Whether a text is a number with room in the code field, where it takes the place of from..to: nine digits at most with what stays.
     *  What it replaces with one digit behind it counts as typed, because some keyboards hand over again what stands there; the field cuts it as it does a tenth key. */
    public static boolean fits(String text, String shown, int from, int to) {
        String number = number(text), stays = (shown.substring(0, from) + shown.substring(to)).replaceAll("[^0-9]", "");
        return number != null && stays.length() + number.length() <= 9 || text.startsWith(shown.substring(from, to)) && text.substring(to - from).matches("[0-9]");
    }

    private static boolean counts(int c) { return c == '+' || Character.isLetterOrDigit(c); }

    /** A text with a join code whole, else the first web address in a pasted text ("Join us: https://… – see you"), else the text itself: what fromLink() and refused() then read. */
    public static String address(String text) {
        if (Invite.looksLikeOne(text)) return text;
        Matcher found = ADDRESS.matcher(text);
        return found.find() ? found.group() : text;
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

    /** A scanned QR's text: a link of this host for a company, a join code, or the nine digits alone ("482 913 076"); anything else null. */
    public static String scanned(String text) {
        String value = text == null ? "" : text.trim();
        if (!Invite.looksLikeOne(value) && !value.matches("[\\d\\s-]+")) return fromLink(value);
        try { return code(value); } catch (IllegalArgumentException error) { return null; }
    }

    /** Why scanned() did not take a QR: a My ID code, a damaged link or join code, or the caller's message. */
    public static String refused(String text, String other) {
        if (isMyId(plain(text))) return MY_ID_WORDS;
        String incomplete = incomplete(text);
        return incomplete == null ? other : incomplete;
    }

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
