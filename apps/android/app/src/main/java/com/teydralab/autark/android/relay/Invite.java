// Owns: a join code (AJ1-, the company's nine digits, a dash and 43 characters) as this phone reads it, and what its secret
// becomes on the way through our server: the id the maker looks it up by, and the sealed secret itself. The 43 characters hold
// 16 bytes that name the company and the device that made the code, and the 16 secret ones; it works once, for half an hour.
// Same format, words and bytes as apps/desktop's shared/company/invite.ts.
// Never: makes a join code, keeps one, or puts one into a message or a log.
package com.teydralab.autark.android.relay;

import java.util.Arrays;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class Invite {
    public static final String INCOMPLETE = "This join code is not complete. Copy all of it: AJ1-, nine digits, a dash and 43 characters.";
    /** The code inside a longer text ("Our code: AJ1-…, see you"); a longer run of the same characters is none. */
    private static final Pattern INSIDE = Pattern.compile("(?i)(?<![a-z0-9_-])aj1-[0-9]{9}-[a-z0-9_-]{43}(?![a-z0-9_-])");
    private static final Pattern WHOLE = Pattern.compile("AJ1-([0-9]{9})-([A-Za-z0-9_-]{43})");

    /** The Company ID, and the 43 characters behind it. */
    public final String digits, last43;
    private final byte[] bind, secret;

    private Invite(String digits, String last43, byte[][] parts) { this.digits = digits; this.last43 = last43; bind = parts[0]; secret = parts[1]; }

    /** Whether a text is meant as a join code, complete or not. */
    public static boolean looksLikeOne(String text) { return text != null && (text.trim().regionMatches(true, 0, "AJ1-", 0, 4) || INSIDE.matcher(text).find()); }

    /** The code in a typed, pasted or scanned text; throws INCOMPLETE when it is not all there. */
    public static Invite of(String text) {
        Matcher inside = INSIDE.matcher(text);
        String value = inside.find() ? inside.group() : text.replaceAll("[\\s\\p{Z}\\p{Cf}]", "");
        Matcher whole = WHOLE.matcher(value.length() < 3 ? value : value.substring(0, 3).toUpperCase(Locale.ROOT) + value.substring(3));
        byte[][] parts = whole.matches() ? ProofV2.codeParts(whole.group(2)) : null;
        if (parts == null) throw new IllegalArgumentException(INCOMPLETE);
        return new Invite(whole.group(1), whole.group(2), parts);
    }

    /** The code as it is written, without spaces. */
    public String text() { return "AJ1-" + digits + "-" + last43; }

    /** Whether this device of this company (both keys base64url) made the code. */
    boolean madeBy(String company, String device) { return Arrays.equals(ProofV2.bind(company, device), bind); }

    /** What a meeting server is asked for: the 16 bytes that name the maker, base64url. */
    String bind() { return Crypto.b64url(bind); }

    /** What the maker finds the code by; it says nothing about the secret. */
    String id() { return "ai_" + Crypto.b64url(Arrays.copyOf(Crypto.sha256(Crypto.concat(Crypto.utf8("wf-invite-v1|id|"), secret)), 16)); }

    /** The secret, sealed for the one device that has this session and transcript. */
    String sealed(byte[] session, byte[] transcript) { return Crypto.b64url(Crypto.seal(Crypto.hkdf(session, transcript, "wf-invite-v1 seal", 32), 0, secret)); }
}
