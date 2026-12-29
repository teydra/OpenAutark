// Owns: addresses as they stand in a message and an SDP (29.12.2026), by the one spelling rule of the PC's find/address.ts, because
// the parsers of Node, Java and Swift do not agree on the odd ones: IPv4 is four numbers 0-255 without leading zeros; IPv6 is eight
// groups of 1-4 hex digits, or fewer with one `::`, no dotted end, no zone.
// Never: whether an address can be reached, or whose it is.
package com.teydralab.autark.android.relay.find;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class Places {
    private static final Pattern PLACE = Pattern.compile("(?:\\[([0-9a-fA-F:]+)\\]|([0-9.]+)):([0-9]{1,5})");
    private static final Pattern TURN = Pattern.compile("turn:([^?]+)\\?transport=(?:udp|tcp)");
    private static final Pattern GROUP = Pattern.compile("[0-9a-fA-F]{1,4}");
    private static final Pattern BYTE = Pattern.compile("0|[1-9][0-9]{0,2}");

    private Places() {}

    /** 4 or 6 when `text` is an address, else 0. */
    static int ip(String text) {
        String[] parts = text.split("\\.", -1);
        if (parts.length == 4) {
            for (String part : parts) if (!BYTE.matcher(part).matches() || Integer.parseInt(part) > 255) return 0;
            return 4;
        }
        int gap = text.indexOf("::");
        if (gap < 0) return groups(text) == 8 ? 6 : 0;
        String before = text.substring(0, gap), after = text.substring(gap + 2);
        int first = before.isEmpty() ? 0 : groups(before), second = after.isEmpty() ? 0 : groups(after);
        return first >= 0 && second >= 0 && first + second <= 7 ? 6 : 0;
    }

    /** How many groups stand in `text`, or a number below zero when one is none. */
    private static int groups(String text) {
        String[] all = text.split(":", -1);
        for (String group : all) if (!GROUP.matcher(group).matches()) return -100;
        return all.length;
    }

    static boolean port(String text, int least) {
        if (text.isEmpty() || text.length() > 5 || text.charAt(0) == '0') return false;
        for (int i = 0; i < text.length(); i++) if (text.charAt(i) < '0' || text.charAt(i) > '9') return false;
        int port = Integer.parseInt(text);
        return port >= least && port <= 65_535;
    }

    /** 4 or 6 when `text` is `ip:port` or `[ip6]:port`, else 0. */
    static int place(String text) {
        Matcher match = PLACE.matcher(text);
        if (!match.matches() || !port(match.group(3), 1)) return 0;
        boolean six = match.group(1) != null;
        return ip(six ? match.group(1) : match.group(2)) == (six ? 6 : 4) ? six ? 6 : 4 : 0;
    }

    /** 4 or 6 when `text` is `turn:<place>?transport=udp` or `=tcp`, else 0. */
    static int turn(String text) {
        Matcher match = TURN.matcher(text);
        return match.matches() ? place(match.group(1)) : 0;
    }
}
