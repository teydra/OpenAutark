// Owns: why a link ended, as one of a few fixed kinds for this phone's log (24.12.2026: the log said only that a channel had
// ended, and a test phone whose own network went away read like a fault of the link).
// Never: hands on an exception's text or what the other side wrote – either may hold an address.
package com.teydralab.autark.android.relay;

import java.util.Locale;

final class Ended {
    /** This phone ended it: another way took over, its device was let go, or the connection stopped. */
    static final String HERE = "closed here";
    /** Nothing answered a ping, or nothing came for longer than the other side's pings allow. */
    static final String SILENT = "no answer";
    static final String UNSENT = "send failed";
    /** What no Autark sends: too large, out of order, or not opened by the channel's key. */
    static final String BROKEN = "broken frame";
    /** The words of a system's or WebSocketClient's own exception, and the kind each stands for. */
    private static final String[][] KINDS = {
        { "abort", "connection aborted" }, // Android's word when this phone's own network goes
        { "reset", "connection reset" }, { "timed out", "connection timed out" }, { "eofexception", "connection ended" },
        { "too large", BROKEN }, { "masked", BROKEN }, { "opcode", BROKEN },
    };

    private Ended() {}

    /** The kind of a WebSocketClient's reason; "connection lost" for one that is not known. */
    static String kind(String reason) {
        String said = reason == null ? "" : reason.toLowerCase(Locale.ROOT);
        if (said.equals("closed")) return HERE;
        if (said.equals(SILENT) || said.equals(UNSENT)) return said;
        if (said.matches("server closed \\(\\d{1,5}\\)")) return "closed by the other side " + said.substring(said.indexOf('('));
        for (String[] one : KINDS) if (said.contains(one[0])) return one[1];
        return "connection lost";
    }

    /** The meeting server ended this one tunnel: its code (closed, quota, off, slow, forbidden) when it is a plain word. */
    static String server(String code) { return "meeting server: " + (code != null && code.matches("[a-z-]{1,20}") ? code : "no code"); }

    /** The link to the meeting server ended, and every tunnel in it. */
    static String link(String reason) { return "meeting server link: " + kind(reason); }
}
