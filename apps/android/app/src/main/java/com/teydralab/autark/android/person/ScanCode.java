// Owns: the text one of a person's devices shows another to scan (shared/person/scan-code.ts).
// The value stays in the fragment, never in a request. A place here is a hint, not permission to dial it.
// Never: makes the value, decides when it expires, or reads a company's code.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.nio.ByteBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class ScanCode {
    private static final String START = "https://openautark.com/my-id/#id1.";
    private static final String END = ".id";
    private static final byte VERSION = 1;
    private static final int FIXED = 1 + 4 + 32 + 16; // version, number, fingerprint, value
    private static final int PLACE = 4 + 2; // IPv4, port
    public static final int MOST_PLACES = 3;
    private static final Pattern ADDRESS = Pattern.compile("([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3}):([0-9]{1,5})");

    public final String number;
    public final String device;
    public final List<String> at;
    private final byte[] value;

    private ScanCode(String number, String device, byte[] value, List<String> at) {
        this.number = number;
        this.device = device;
        this.value = value;
        this.at = Collections.unmodifiableList(at);
    }

    public byte[] value() { return value.clone(); }

    /** The old device gives its fingerprint in lower-case hex and its places as address:port, in order of preference. */
    public static String text(String number, String device, byte[] value, List<String> at) {
        if (!PersonProof.isNumber(number) || device == null || !device.matches("[0-9a-f]{64}") || value == null || value.length != 16 || at == null)
            throw new IllegalArgumentException("Not a My ID scan code.");
        ByteBuffer bytes = ByteBuffer.allocate(FIXED + MOST_PLACES * PLACE);
        bytes.put(VERSION).putInt(Integer.parseInt(number));
        for (int i = 0; i < device.length(); i += 2) bytes.put((byte) Integer.parseInt(device.substring(i, i + 2), 16));
        bytes.put(value);
        for (String place : at) {
            byte[] next = placeIn(place);
            if (next != null) bytes.put(next);
            if (!bytes.hasRemaining()) break;
        }
        return START + Crypto.b64url(Arrays.copyOf(bytes.array(), bytes.position())) + END;
    }

    private static byte[] placeIn(String place) {
        if (place == null) return null;
        Matcher parts = ADDRESS.matcher(place);
        if (!parts.matches()) return null;
        int port = Integer.parseInt(parts.group(5));
        if (port < 1024 || port > 65_535) return null;
        ByteBuffer bytes = ByteBuffer.allocate(PLACE);
        for (int i = 1; i <= 4; i++) {
            int octet = Integer.parseInt(parts.group(i));
            if (octet > 255) return null;
            bytes.put((byte) octet);
        }
        return bytes.putShort((short) port).array();
    }

    /** The new device reads exactly the text it scanned, or gets null if it is not a My ID code. */
    public static ScanCode read(String text) {
        if (text == null || text.length() > 200 || text.length() < START.length() + END.length()
                || !text.startsWith(START) || !text.endsWith(END)) return null;
        String inside = text.substring(START.length(), text.length() - END.length());
        if (!Keys.isLetters(inside, 71, 95)) return null;
        byte[] raw;
        try { raw = Crypto.fromB64url(inside); }
        catch (IllegalArgumentException none) { return null; }
        int more = raw.length - FIXED;
        if (more < 0 || more % PLACE != 0 || more > MOST_PLACES * PLACE || !Crypto.b64url(raw).equals(inside)) return null;
        ByteBuffer bytes = ByteBuffer.wrap(raw);
        if (bytes.get() != VERSION) return null;
        String number = String.format(Locale.ROOT, "%09d", bytes.getInt());
        if (!PersonProof.isNumber(number)) return null;
        byte[] device = new byte[32];
        byte[] value = new byte[16];
        bytes.get(device).get(value);
        List<String> at = new ArrayList<>();
        while (bytes.hasRemaining()) {
            String address = (bytes.get() & 255) + "." + (bytes.get() & 255) + "." + (bytes.get() & 255) + "." + (bytes.get() & 255);
            int port = bytes.getShort() & 0xffff;
            if (port < 1024) return null;
            at.add(address + ":" + port);
        }
        return new ScanCode(number, Crypto.hex(device), value, at);
    }
}
