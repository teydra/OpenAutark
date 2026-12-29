// Owns: the text of a QR code that pairs without our server (29.12.2026), read and written byte for byte as the PC's find/links.ts:
//   https://openautark.com/my-id/#id2.<91 characters>.id   68 bytes: version 2 | purpose | fingerprint of the showing device's key (32)
//   | value (16) | three local addresses, IPv4 and port (6 each); places not used are zeros, at the end
// A company's begins with https://openautark.com/pair/#id2.: the phone's own camera opens the app with that address
// (AndroidManifest.xml). It is read under either; a device's or a friend's stands under /my-id/ alone.
// Bytes: test/link-vectors/find-v1.json, `qr`. An older device still shows `#id1.`: person/ScanCode reads that one.
// Never: whether a value is still open, or who may come in.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.ProofV2;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public final class Qr {
    /** What the code of a device or a friend begins with, and a company's. */
    public static final String START = "https://openautark.com/my-id/#id2.";
    public static final String COMPANY_START = "https://openautark.com/pair/#id2.";
    public static final int MOST_PLACES = 3;
    private static final String END = ".id";
    private static final List<String> PURPOSES = Arrays.asList(ProofV2.DEVICE, ProofV2.PERSON, ProofV2.COMPANY);
    private static final int VERSION = 2, BYTES = 68, FINGERPRINT = 2, VALUE = 34, PLACES = 50, PLACE = 6, LEAST_PORT = 1024;

    /** What it is for: ProofV2.DEVICE, PERSON or COMPANY. */
    public final String want;
    /** SHA-256 of the showing device's Ed25519 key, and the 16 secret bytes. */
    public final byte[] fingerprint, value;
    /** `ip:port`, IPv4: where the showing device takes /pair in its own network. */
    public final List<String> at;

    /** Throws for anything read() would not give back. */
    public Qr(String want, byte[] fingerprint, byte[] value, List<String> at) {
        if (!PURPOSES.contains(want) || fingerprint.length != 32 || value.length != 16 || at.size() > MOST_PLACES) throw new IllegalArgumentException("not a code");
        for (String place : at) if (!fits(place)) throw new IllegalArgumentException("not a place");
        this.want = want;
        this.fingerprint = fingerprint.clone();
        this.value = value.clone();
        this.at = Collections.unmodifiableList(new ArrayList<>(at));
    }

    /** Those of them a code has room for. */
    public static List<String> places(List<String> of) {
        List<String> some = new ArrayList<>();
        for (String place : of) if (some.size() < MOST_PLACES && fits(place)) some.add(place);
        return some;
    }

    private static boolean fits(String place) { return Places.place(place) == 4 && Places.port(place.substring(place.indexOf(':') + 1), LEAST_PORT); }

    public String text() {
        byte[] out = new byte[BYTES];
        out[0] = VERSION;
        out[1] = (byte) (PURPOSES.indexOf(want) + 1);
        System.arraycopy(fingerprint, 0, out, FINGERPRINT, 32);
        System.arraycopy(value, 0, out, VALUE, 16);
        for (int i = 0; i < at.size(); i++) {
            String[] parts = at.get(i).split("[.:]");
            for (int j = 0; j < 4; j++) out[PLACES + i * PLACE + j] = (byte) Integer.parseInt(parts[j]);
            int port = Integer.parseInt(parts[4]);
            out[PLACES + i * PLACE + 4] = (byte) (port >> 8);
            out[PLACES + i * PLACE + 5] = (byte) port;
        }
        return (want.equals(ProofV2.COMPANY) ? COMPANY_START : START) + Strict.b64url(out) + END;
    }

    /** Whether a text begins as such a code does: it is one, or one that is not all there. */
    public static boolean begins(String text) { return text.startsWith(START) || text.startsWith(COMPANY_START); }

    /** Null: this is no such code. */
    public static Qr read(String text) {
        if (text == null || !begins(text)) return null;
        boolean company = text.startsWith(COMPANY_START);
        int start = (company ? COMPANY_START : START).length();
        if (text.length() < start + END.length() || !text.endsWith(END)) return null;
        byte[] bytes = Strict.b64url(text.substring(start, text.length() - END.length()), BYTES, BYTES);
        if (bytes == null || bytes[0] != VERSION || bytes[1] < 1 || bytes[1] > PURPOSES.size()) return null;
        if (company && !PURPOSES.get(bytes[1] - 1).equals(ProofV2.COMPANY)) return null;
        List<String> at = new ArrayList<>();
        boolean ended = false;
        for (int from = PLACES; from < BYTES; from += PLACE) {
            int[] place = new int[PLACE];
            int any = 0;
            for (int i = 0; i < PLACE; i++) any |= place[i] = bytes[from + i] & 255;
            if (any == 0) { ended = true; continue; }
            if (ended) return null;
            at.add(place[0] + "." + place[1] + "." + place[2] + "." + place[3] + ":" + (place[4] << 8 | place[5]));
        }
        try { return new Qr(PURPOSES.get(bytes[1] - 1), Arrays.copyOfRange(bytes, FINGERPRINT, VALUE), Arrays.copyOfRange(bytes, VALUE, PLACES), at); }
        catch (IllegalArgumentException bad) { return null; }
    }
}
