// Owns: which SDP a device takes from another one, and what is left of it, written a second time from the design's text and from today's
// server check (services/remote-relay/src/intro.ts) for FindVectorsTest ("Autark without our server", PR 0, 29.12.2026). The SDP is taken
// apart and built anew, so nothing that is not named here reaches WebRTC. Never: the rest of the message (FindBytes). Test code.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class FindSdp {
    private static final Pattern ORIGIN = Pattern.compile("o=- [0-9]{1,20} [0-9]{1,10} IN IP4 (0\\.0\\.0\\.0|127\\.0\\.0\\.1)");
    private static final Pattern MEDIA = Pattern.compile("m=application ([0-9]{1,5}) UDP/DTLS/SCTP webrtc-datachannel");
    private static final Pattern FIELD = Pattern.compile("a=(end-of-candidates|mid:0|sctp-port:5000|ice-options:trickle(?: renomination)?"
        + "|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}|fingerprint:sha-256 (?:[0-9a-fA-F]{2}:){31}[0-9a-fA-F]{2}"
        + "|setup:(?:actpass|active|passive)|max-message-size:[0-9]{1,9})");
    private static final Pattern CANDIDATE = Pattern.compile("a=candidate:([a-fA-F0-9]{1,32}) 1 (?:udp|UDP) ([1-9][0-9]{0,9}) ([0-9a-fA-F.:]+) ([1-9][0-9]{0,4})"
        + " typ (host|srflx|relay)(?: raddr ([0-9a-fA-F.:]+) rport ([0-9]{1,5}))?(?: generation 0)?(?: ufrag ([A-Za-z0-9+/]{4,16}))?(?: network-id [0-9]{1,5})?(?: network-cost [0-9]{1,4})?");
    /** May stand between `t=` and `m=`, each once. */
    private static final List<String> SESSION = java.util.Arrays.asList("a=group:BUNDLE 0", "a=extmap-allow-mixed", "a=msid-semantic:WMS *", "a=msid-semantic: WMS");

    private FindSdp() {}

    /** The SDP as it goes to WebRTC, or null. `op` is `offer` or `answer`, `turn` 1 for the direct try, 2 for the one through a PC. */
    static String checked(String op, long turn, String sdp) {
        if (!FindBytes.isSdpText(sdp)) return null;
        String[] lines = sdp.replaceFirst("\r?\n$", "").split("\r?\n", -1);
        if (lines.length < 4 || !lines[0].equals("v=0") || !ORIGIN.matcher(lines[1]).matches() || !lines[2].equals("s=-") || !lines[3].equals("t=0 0")) return null;
        Map<String, String> seen = new LinkedHashMap<>();
        List<String> candidates = new ArrayList<>();
        List<Matcher> found = new ArrayList<>();
        int i = 4;
        while (i < lines.length && SESSION.contains(lines[i])) if (seen.put(lines[i], lines[i++]) != null) return null;
        if (i + 1 >= lines.length) return null;
        Matcher media = MEDIA.matcher(lines[i++]);
        String on = lines[i++];
        if (!media.matches() || !FindBytes.isPort(media.group(1), 1)) return null;
        if (!(on.startsWith("c=IN IP4 ") && FindBytes.isIp4(on.substring(9))) && !(on.startsWith("c=IN IP6 ") && FindBytes.isIp6(on.substring(9)))) return null;
        for (; i < lines.length; i++) {
            Matcher candidate = CANDIDATE.matcher(lines[i]);
            if (candidate.matches()) { found.add(candidate); continue; }
            if (!FIELD.matcher(lines[i]).matches() || seen.put(lines[i].split(":", 2)[0], lines[i]) != null) return null;
        }
        for (String must : new String[] {"a=mid", "a=sctp-port", "a=ice-ufrag", "a=ice-pwd", "a=fingerprint", "a=setup"}) if (!seen.containsKey(must)) return null;
        if (seen.get("a=setup").equals("a=setup:actpass") != op.equals("offer") || found.isEmpty() || found.size() > 16) return null;
        for (Matcher one : found) {
            String text = candidate(one, turn, seen.get("a=ice-ufrag").substring("a=ice-ufrag:".length()));
            if (text == null) return null;
            candidates.add(text);
        }
        List<String> out = new ArrayList<>(java.util.Arrays.asList("v=0", lines[1], "s=-", "t=0 0", "a=group:BUNDLE 0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0"));
        for (String name : new String[] {"a=mid", "a=ice-ufrag", "a=ice-pwd", "a=fingerprint", "a=setup", "a=sctp-port", "a=max-message-size"}) if (seen.containsKey(name)) out.add(seen.get(name));
        out.addAll(candidates);
        out.add("a=end-of-candidates");
        return String.join("\r\n", out) + "\r\n";
    }

    private static String candidate(Matcher c, long turn, String ufrag) {
        String ip = c.group(3), kind = c.group(5), from = c.group(6);
        if (Long.parseLong(c.group(2)) > 0x7fffffffL || !isIp(ip) || !FindBytes.isPort(c.group(4), 1024)) return null;
        if (c.group(8) != null && !c.group(8).equals(ufrag)) return null;
        if (from != null && (kind.equals("host") || !isIp(from) || Integer.parseInt(c.group(7)) > 65535)) return null;
        if (kind.equals("relay") && (turn != 2 || !ip.matches("(192\\.0\\.2|198\\.51\\.100|203\\.0\\.113)\\.[0-9]+"))) return null;
        return "a=candidate:" + c.group(1) + " 1 udp " + c.group(2) + " " + ip + " " + c.group(4) + " typ " + kind + (from == null ? "" : " raddr " + from + " rport " + Integer.parseInt(c.group(7)));
    }

    private static boolean isIp(String text) { return FindBytes.isIp4(text) || FindBytes.isIp6(text); }
}
