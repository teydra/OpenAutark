// Owns: which company a pairing is meant for, as one text the screens hand on: "<company key>#<nine digits>" when the key is
// known – from a pair link or its QR code, or from what this phone stored – and the nine digits alone when a person typed
// them. With the key only devices of exactly that company count (RelayLink.find); digits alone name no company for certain,
// so the person compares the four digits first (relay/CodeCheck). A key that came with a link another app opened narrows the
// search and vouches for nothing (`opened`, "opened#" before the text): the pairing then goes as after digits alone.
// Same format and words as apps/desktop's shared/company/codes.ts.
// Never: guesses a key, or reads a link whose key part is damaged as digits alone.
package com.teydralab.autark.android.relay;

public final class PairTarget {
    public static final String INCOMPLETE = "This link is not complete. Scan the QR code again.";
    /** A phone has no field for a join code, so it names the QR code alone. */
    static final String SEVERAL = "Several companies have these digits. Scan the QR code instead.";
    private static final String OPENED = "opened#";

    /** The Company ID or My ID, digits only. */
    public final String digits;
    /** The company's public key (raw Ed25519, base64url), or null when only the digits are known. */
    public final String companyKey;
    /** Another app opened this one with the key: nobody scanned it here. */
    public final boolean opened;

    private PairTarget(String digits, String companyKey, boolean opened) { this.digits = digits; this.companyKey = companyKey; this.opened = opened; }

    /** "<key>#<digits>", the same as opened() marks it, or "<digits>" (spaces and dashes allowed); throws with a short sentence else. */
    public static PairTarget of(String text) {
        String value = text == null ? "" : text.trim();
        boolean opened = value.startsWith(OPENED);
        if (opened) value = value.substring(OPENED.length());
        int hash = value.lastIndexOf('#');
        String key = hash < 0 ? null : value.substring(0, hash);
        if (key == null ? opened : !isKey(key)) throw new IllegalArgumentException(INCOMPLETE);
        String digits = value.substring(hash + 1).replaceAll("[\\s-]", "");
        boolean valid = Crypto.codeOk(digits) || Crypto.shiftedCompanyId(digits);
        if (key != null && !valid) throw new IllegalArgumentException(INCOMPLETE);
        if (!digits.matches("\\d+")) throw new IllegalArgumentException("Enter the 9-digit Company ID or My ID.");
        if (digits.length() != 9) throw new IllegalArgumentException("A code has 9 digits.");
        if (!valid) throw new IllegalArgumentException("This code has a typo. Check the digits.");
        return new PairTarget(digits, key, opened);
    }

    /** The company itself: its key and its Company ID. */
    public static String company(String companyKey) { return companyKey + "#" + Crypto.companyId(companyKey); }

    /** The same company, its key from an opened link. */
    PairTarget opened() { return companyKey == null ? this : new PairTarget(digits, companyKey, true); }

    /** Nothing here vouches for the company: the device that answers has to prove the last four of eight digits. */
    boolean digitsAlone() { return companyKey == null || opened; }

    /** The text `of` reads back. */
    public String text() { return companyKey == null ? digits : (opened ? OPENED : "") + companyKey + "#" + digits; }

    private static boolean isKey(String text) {
        if (!text.matches(Proofs.KEY)) return false;
        try { byte[] raw = Crypto.fromB64url(text); return raw.length == 32 && Crypto.b64url(raw).equals(text); }
        catch (IllegalArgumentException error) { return false; }
    }
}
