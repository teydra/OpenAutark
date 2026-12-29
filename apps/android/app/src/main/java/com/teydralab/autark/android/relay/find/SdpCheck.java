// Owns: which SDP from the other side is taken before WebRTC sees it (29.12.2026), as the PC's shared/link/sdp-check.ts: only the
// lines of one plain data channel, only addresses and no names, at most 16 candidates and 5,300 characters, and everything written
// new, so nothing but checked values reaches the native parser. `typ relay` only in try 2, and only in the made-up ranges our own
// passing PC hands out: behind them nothing outside that PC can be reached. RtcSignal does the same for the way through our server,
// with that way's larger limits.
// Vectors: apps/desktop/test/link-vectors/find-v1.json, `sdp`.
// Never: WebRTC, which try runs, or whose fingerprint it is.
package com.teydralab.autark.android.relay.find;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class SdpCheck {
    static final int MAX_CANDIDATES = 16;
    private static final String IP = "[a-fA-F0-9:.]{2,45}";
    private static final Pattern CANDIDATE = Pattern.compile("a=candidate:([a-fA-F0-9]{1,32}) 1 (?:udp|UDP) ([1-9][0-9]{0,9}) (" + IP + ") ([0-9]{1,5}) typ (host|srflx|relay)"
        + "(?: raddr (" + IP + ") rport ([0-9]{1,5}))?(?: generation 0)?(?: ufrag ([A-Za-z0-9+/]{4,16}))?(?: network-id [0-9]{1,5})?(?: network-cost [0-9]{1,4})?");
    private static final Pattern ORIGIN = Pattern.compile("o=- [0-9]{1,20} [0-9]{1,10} IN IP4 (?:0\\.0\\.0\\.0|127\\.0\\.0\\.1)");
    private static final Pattern MEDIA = Pattern.compile("m=application ([0-9]{1,5}) UDP/DTLS/SCTP webrtc-datachannel");
    private static final Pattern CONNECTION = Pattern.compile("c=IN IP([46]) ([^ ]{2,45})");
    private static final Pattern MADE_UP = Pattern.compile("(?:192\\.0\\.2|198\\.51\\.100|203\\.0\\.113)\\..*");
    private static final Pattern FIELD = Pattern.compile("a=(end-of-candidates|mid:0|sctp-port:5000|ice-options:trickle(?: renomination)?|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}"
        + "|fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(?:actpass|active|passive)|max-message-size:[0-9]{1,9})");
    private static final String[] NEEDED = {"mid", "ice-ufrag", "ice-pwd", "fingerprint", "setup", "sctp-port"};

    private SdpCheck() {}

    /** The SDP written new from its checked values, or null. `attempt`: 1 direct, 2 through a passing PC. */
    public static String check(Object value, boolean offer, int attempt) {
        if (!(value instanceof String) || Messages.inJson((String) value) > Messages.MAX_SDP) return null;
        String text = (String) value;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if ((c < ' ' || c > '~') && c != '\r' && c != '\n') return null;
        }
        List<String> lines = new ArrayList<>(Arrays.asList(text.split("\r?\n", -1)));
        if (lines.get(lines.size() - 1).isEmpty()) lines.remove(lines.size() - 1); // one line end at the end is none too many
        for (String line : lines) if (line.indexOf('\r') >= 0) return null;
        if (lines.size() < 6 || !lines.get(0).equals("v=0") || !ORIGIN.matcher(lines.get(1)).matches() || !lines.get(2).equals("s=-") || !lines.get(3).equals("t=0 0")) return null;
        Set<String> optional = new HashSet<>(Arrays.asList("a=group:BUNDLE 0", "a=extmap-allow-mixed", "a=msid-semantic:WMS *", "a=msid-semantic: WMS"));
        int at = 4;
        while (at < lines.size() && optional.remove(lines.get(at))) at++;
        if (at + 2 > lines.size()) return null;
        Matcher media = MEDIA.matcher(lines.get(at)), connection = CONNECTION.matcher(lines.get(at + 1));
        if (!media.matches() || !Places.port(media.group(1), 1) || !connection.matches() || Places.ip(connection.group(2)) != Integer.parseInt(connection.group(1))) return null;
        Map<String, String> fields = new LinkedHashMap<>();
        List<String> candidates = new ArrayList<>();
        for (String line : lines.subList(at + 2, lines.size())) {
            if (line.startsWith("a=candidate:")) { candidates.add(line); continue; }
            Matcher field = FIELD.matcher(line);
            if (!field.matches() || fields.put(field.group(1).split(":", 2)[0], line) != null) return null;
        }
        if (candidates.isEmpty() || candidates.size() > MAX_CANDIDATES || !fields.keySet().containsAll(Arrays.asList(NEEDED))) return null;
        if (fields.get("setup").equals("a=setup:actpass") != offer) return null;
        String ufrag = fields.get("ice-ufrag").substring("a=ice-ufrag:".length());
        List<String> out = new ArrayList<>(Arrays.asList("v=0", lines.get(1), "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0"));
        for (String name : NEEDED) out.add(fields.get(name));
        if (fields.containsKey("max-message-size")) out.add(fields.get("max-message-size"));
        for (String line : candidates) {
            String clean = candidate(line, ufrag, attempt);
            if (clean == null) return null;
            out.add(clean);
        }
        out.add("a=end-of-candidates");
        return String.join("\r\n", out) + "\r\n";
    }

    private static String candidate(String line, String ufrag, int attempt) {
        Matcher match = CANDIDATE.matcher(line);
        if (!match.matches()) return null;
        String ip = match.group(3), kind = match.group(5), related = match.group(6);
        if (Places.ip(ip) == 0 || !Places.port(match.group(4), 1024) || Long.parseLong(match.group(2)) > Integer.MAX_VALUE) return null;
        if (match.group(8) != null && !match.group(8).equals(ufrag)) return null;
        if (kind.equals("relay") && (attempt != 2 || !MADE_UP.matcher(ip).matches())) return null;
        if (related != null && (kind.equals("host") || Places.ip(related) == 0 || Integer.parseInt(match.group(7)) > 65_535)) return null;
        return "a=candidate:" + match.group(1) + " 1 udp " + match.group(2) + " " + ip + " " + match.group(4) + " typ " + kind
            + (related == null ? "" : " raddr " + related + " rport " + Integer.parseInt(match.group(7)));
    }

    /**
     * Our own SDP as it goes out: the strict form, cut to what a message holds. Of too many candidates those with the highest priority
     * stay, but one that a STUN server saw always does: without it nobody outside the own network gets through. Null: nothing left to send.
     */
    public static String own(String sdp, boolean offer, int attempt) {
        List<String> head = new ArrayList<>(), found = new ArrayList<>();
        for (String line : sdp.split("\r?\n")) {
            if (!line.startsWith("a=candidate:")) { head.add(line); continue; }
            Matcher match = CANDIDATE.matcher(line);
            if (match.matches() && Places.ip(match.group(3)) != 0 && Places.port(match.group(4), 1024)) found.add(line);
        }
        found.sort((a, b) -> Long.compare(weight(b), weight(a)));
        for (int most = Math.min(MAX_CANDIDATES, found.size()); most > 0; most--) {
            String clean = check(String.join("\r\n", head) + "\r\n" + String.join("\r\n", found.subList(0, most)) + "\r\n", offer, attempt);
            if (clean != null && Messages.inJson(clean) <= MAX_OWN) return clean;
        }
        return null;
    }

    /** What our own SDP may take, so that `a` and the envelope beside it stay within the longest message as well. */
    private static final int MAX_OWN = 5200;

    private static long weight(String candidate) {
        Matcher match = CANDIDATE.matcher(candidate);
        if (!match.matches()) return 0;
        long priority = Long.parseLong(match.group(2));
        return match.group(5).equals("host") ? priority : priority + (1L << 33);
    }
}
