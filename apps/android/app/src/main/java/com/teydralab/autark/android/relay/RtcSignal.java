// Direct data channels only. Rebuild a single, complete SDP before it goes to the introduction
// service or into libwebrtc. No remote ICE servers, trickle, names or media; a relay candidate only in a try
// through a company PC, and only with an address such a PC makes up.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

final class RtcSignal {
    private static final int MAX_LINE = 512;
    private RtcSignal() {}

    static List<String> servers(List<String> local) throws IOException {
        List<String> out = new ArrayList<>();
        for (String url : local) {
            if (url == null || !stunUrl(url) || out.size() >= 4) throw new IOException("Expected STUN servers only.");
            out.add(url);
        }
        return out;
    }

    /** stun:host or stun:host:port – no user, query or transport, at most 200 characters. */
    static boolean stunUrl(String url) {
        return url.length() <= 200 && url.matches("stun:[A-Za-z0-9.\\-]{1,190}(:[0-9]{1,5})?|stun:\\[[0-9A-Fa-f:.]{2,45}\\](:[0-9]{1,5})?");
    }

    /** An IP literal and port this phone sends checks to or names: outside the blocked ranges, port 1024–65535. */
    static boolean allowedAddress(String host, int port) {
        if (port < 1024 || port > 65535) return false;
        byte[] ip = ip(host);
        if (ip == null) return false;
        if (ip.length == 16) {
            if (prefix(ip, new byte[10], 80) && (ip[10] & 0xff) == 0xff && (ip[11] & 0xff) == 0xff) return allowedV4(Arrays.copyOfRange(ip, 12, 16)); // ::ffff:a.b.c.d
            if (prefix(ip, new byte[12], 96)) return false; // ::, ::1 and the IPv4-compatible range
            if (prefix(ip, new byte[] { 0, 0x64, (byte) 0xff, (byte) 0x9b, 0, 0, 0, 0, 0, 0, 0, 0 }, 96)) return false; // 64:ff9b::/96
            if ((ip[0] & 0xff) == 0xfe && (ip[1] & 0xc0) == 0x80) return false; // fe80::/10
            return (ip[0] & 0xff) != 0xff; // ff00::/8
        }
        return allowedV4(ip);
    }

    private static boolean allowedV4(byte[] ip) {
        int first = ip[0] & 0xff;
        if (first == 0 || first == 127 || first >= 224) return false; // 0/8, loopback, multicast 224/4, 240/4 and broadcast
        return !(first == 169 && (ip[1] & 0xff) == 254); // link-local, 169.254.169.254 too
    }

    private static boolean prefix(byte[] ip, byte[] start, int bits) {
        for (int i = 0; i < bits / 8; i++) if (ip[i] != start[i]) return false;
        return true;
    }

    /** The bytes of an IPv4 (four decimal parts) or IPv6 literal (an embedded IPv4 tail allowed), else null – never a lookup. */
    static byte[] ip(String text) {
        if (text == null || text.isEmpty() || text.length() > 45) return null;
        return text.indexOf(':') >= 0 ? ip6(text) : ip4(text);
    }

    private static byte[] ip4(String text) {
        String[] parts = text.split("\\.", -1);
        if (parts.length != 4) return null;
        byte[] out = new byte[4];
        for (int i = 0; i < 4; i++) {
            if (!parts[i].matches("[0-9]{1,3}") || (parts[i].length() > 1 && parts[i].charAt(0) == '0')) return null;
            int value = Integer.parseInt(parts[i]);
            if (value > 255) return null;
            out[i] = (byte) value;
        }
        return out;
    }

    private static byte[] ip6(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (!lower.matches("[0-9a-f:.]+")) return null;
        byte[] tail = null;
        int dot = lower.indexOf('.');
        if (dot >= 0) { // an IPv4 tail: a.b.c.d after the last colon
            int colon = lower.lastIndexOf(':');
            if (colon > dot) return null;
            tail = ip4(lower.substring(colon + 1));
            if (tail == null) return null;
            lower = lower.substring(0, colon + 1) + "0:0";
        }
        int gap = lower.indexOf("::");
        if (gap >= 0 && lower.indexOf("::", gap + 1) >= 0) return null;
        String[] head = gap < 0 ? lower.split(":", -1) : lower.substring(0, gap).isEmpty() ? new String[0] : lower.substring(0, gap).split(":", -1);
        String[] rest = gap < 0 ? new String[0] : lower.substring(gap + 2).isEmpty() ? new String[0] : lower.substring(gap + 2).split(":", -1);
        int groups = head.length + rest.length;
        if ((gap < 0 && groups != 8) || (gap >= 0 && groups > 7)) return null;
        byte[] out = new byte[16];
        if (!groups(head, out, 0) || !groups(rest, out, 16 - 2 * rest.length)) return null;
        if (tail != null) System.arraycopy(tail, 0, out, 12, 4);
        return out;
    }

    private static boolean groups(String[] parts, byte[] out, int at) {
        for (String part : parts) {
            if (!part.matches("[0-9a-f]{1,4}")) return false;
            int value = Integer.parseInt(part, 16);
            out[at++] = (byte) (value >>> 8);
            out[at++] = (byte) value;
        }
        return true;
    }

    private static IOException bad() { return new IOException("Expected a direct data channel."); }

    /** The addresses a company PC that passes on gives out (the desktop's relay-host.ts): they lead nowhere outside of it. */
    private static final String MADE_UP = "(192\\.0\\.2|198\\.51\\.100|203\\.0\\.113)\\..*";

    static String description(String raw, boolean offer) throws IOException { return description(raw, offer, false); }

    /** `passed`: a try through a company PC. */
    static String description(String raw, boolean offer, boolean passed) throws IOException {
        if (raw == null || raw.length() > 14 * 1024 || !raw.matches("[ -~\\r\\n]+")) throw bad();
        String[] lines = raw.split("\\r?\\n");
        if (lines.length < 7 || lines.length > 56 || !lines[0].equals("v=0")
                || !lines[1].matches("o=- [0-9]{1,20} [0-9]{1,10} IN IP4 (0\\.0\\.0\\.0|127\\.0\\.0\\.1)")
                || !lines[2].equals("s=-") || !lines[3].equals("t=0 0")) throw bad();
        int i = 4;
        while (i < lines.length && lines[i].matches("a=(group:BUNDLE 0|extmap-allow-mixed|msid-semantic: *WMS( \\*)?)")) i++;
        if (i + 1 >= lines.length || !lines[i++].matches("m=application [1-9][0-9]{0,4} UDP/DTLS/SCTP webrtc-datachannel")
                || !lines[i++].matches("c=IN IP[46] [0-9a-fA-F:.]{2,45}")) throw bad();
        List<String> candidates = new ArrayList<>();
        Map<String,String> fields = new HashMap<>();
        for (; i < lines.length; i++) {
            String line = lines[i];
            if (line.equals("a=end-of-candidates") || line.matches("a=ice-options:trickle( renomination)?")) continue;
            if (line.startsWith("a=candidate:")) {
                if (line.length() > MAX_LINE || candidates.size() >= 32) throw bad();
                String[] parts = line.split(" ");
                if (parts.length < 8 || !parts[0].matches("a=candidate:[A-Fa-f0-9]{1,32}") || !parts[1].equals("1")
                        || !parts[2].equalsIgnoreCase("udp") || !parts[3].matches("[1-9][0-9]{0,9}")
                        || Long.parseLong(parts[3]) > Integer.MAX_VALUE || !parts[5].matches("[1-9][0-9]{0,4}")
                        || !parts[6].equals("typ") || !(parts[7].matches("host|srflx") || passed && parts[7].equals("relay") && parts[4].matches(MADE_UP))) throw bad();
                if (!allowedAddress(parts[4], Integer.parseInt(parts[5]))) continue;
                // ICE extensions (including related addresses and network ids) are not needed for checking this pair.
                candidates.add(String.join(" ", Arrays.copyOf(parts, 8)));
                continue;
            }
            if (!line.matches("a=(mid:0|sctp-port:5000|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}"
                    + "|fingerprint:sha-256 ([A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(actpass|active|passive)|max-message-size:[0-9]{1,9})")) throw bad();
            if (fields.put(line.substring(2, line.indexOf(':')), line) != null) throw bad();
        }
        if (candidates.isEmpty() || offer != "a=setup:actpass".equals(fields.get("setup"))) throw bad();
        StringBuilder sdp = new StringBuilder("v=0\r\n").append(lines[1]).append("\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n")
                .append("m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\n");
        for (String key : Arrays.asList("mid","ice-ufrag","ice-pwd","fingerprint","setup","sctp-port","max-message-size")) {
            if (!fields.containsKey(key)) {
                if (key.equals("max-message-size")) continue;
                throw bad();
            }
            sdp.append(fields.get(key)).append("\r\n");
        }
        for (String candidate : candidates) sdp.append(candidate).append("\r\n");
        return sdp.append("a=end-of-candidates\r\n").toString();
    }
}
