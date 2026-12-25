// Owns: why a link ended, as the phone's log says it (relay/Ended): each reason a WebSocketClient gives has its kind, the meeting
// server's code passes only as a plain word, and no text of an exception or of the other side gets through – it may hold an address.
// Never: the endings themselves over real sockets (LeavingTest reads their lines in the log).
package com.teydralab.autark.android.relay;

import java.util.Arrays;
import java.util.List;

public final class EndedTest {
    private static int assertions;

    public static void main(String[] args) {
        String[][] kinds = {
            { "closed", "closed here" }, { "no answer", "no answer" }, { "send failed", "send failed" },
            { "server closed (1000)", "closed by the other side (1000)" }, { "server closed (1005)", "closed by the other side (1005)" },
            { "Software caused connection abort", "connection aborted" }, { "Connection reset", "connection reset" }, { "Read timed out", "connection timed out" },
            { "EOFException", "connection ended" }, { "frame too large", "broken frame" }, { "message too large", "broken frame" },
            { "masked server frame", "broken frame" }, { "unknown opcode", "broken frame" }, { "Socket is closed", "connection lost" }, { "", "connection lost" }, { null, "connection lost" },
        };
        for (String[] one : kinds) same(Ended.kind(one[0]), one[1], "a link's end \"" + one[0] + "\"");
        // documentation addresses (RFC 5737, RFC 3849), never a real one
        List<String> telling = Arrays.asList("failed to connect to /192.0.2.7 (port 7311)", "Connection reset by 192.0.2.7", "server closed (1000) by 192.0.2.7", "closed 2001:db8::7", "recvfrom failed: ECONNABORTED at host.example");
        for (String text : telling) {
            for (String said : Arrays.asList(Ended.kind(text), Ended.link(text), Ended.server(text)))
                check(!said.contains("192.0.2.7") && !said.contains("2001:db8") && !said.contains("host.example") && !said.contains("7311"), "nothing of \"" + text + "\" gets through: " + said);
        }
        same(Ended.server("quota"), "meeting server: quota", "the server's code");
        same(Ended.server("host.example"), "meeting server: no code", "a code that is no plain word");
        same(Ended.server(null), "meeting server: no code", "no code");
        same(Ended.link("Connection reset"), "meeting server link: connection reset", "the server link's end");
        System.out.println(assertions + " link-end assertions passed.");
    }

    private static void same(String got, String want, String what) { check(want.equals(got), what + ": " + got + ", not " + want); }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
