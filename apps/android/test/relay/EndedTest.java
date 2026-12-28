// Owns: why a link ended, as the phone's log says it (relay/Ended): each reason a WebSocketClient gives has its kind, the meeting
// server's code passes only as a plain word, and no text of an exception or of the other side gets through – it may hold an address.
// And whose end it was, when the other side ends the socket on this side's close frame.
// Never: the endings themselves over real sockets (LeavingTest reads their lines in the log).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class EndedTest {
    private static int assertions;

    public static void main(String[] args) throws Exception {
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
        whoseEnd(true, "closed here");
        whoseEnd(false, "connection ended");
        System.out.println(assertions + " link-end assertions passed.");
    }

    /** The reader hears the socket end first. `leaves`: on the close frame, while close() still writes it; else nobody here has closed. */
    private static void whoseEnd(boolean leaves, String want) throws Exception {
        CountDownLatch over = new CountDownLatch(1), told = new CountDownLatch(1);
        List<String> reasons = new CopyOnWriteArrayList<>();
        InputStream in = new InputStream() {
            @Override public int read() throws IOException { heard(over); return -1; }
        };
        OutputStream out = new OutputStream() {
            @Override public void write(int one) {}
            @Override public void write(byte[] bytes, int from, int length) throws IOException {
                if ((bytes[from] & 0xff) != 0x88) return; // the upgrade's answer
                over.countDown();
                heard(told);
            }
        };
        Socket socket = new Socket() {
            @Override public OutputStream getOutputStream() { return out; }
            @Override public void setSoTimeout(int ms) {}
        };
        WebSocketClient client = WebSocketClient.accepted(socket, in, "key", new WebSocketClient.Listener() {
            @Override public void text(String text) {}
            @Override public void binary(byte[] data) {}
            @Override public void closed(String reason) { reasons.add(Ended.kind(reason)); told.countDown(); }
        }, 1024);
        client.read();
        if (leaves) client.close(); else over.countDown();
        heard(told);
        check(reasons.equals(Collections.singletonList(want)), "the end is told once, as \"" + want + "\": " + reasons);
    }

    private static void heard(CountDownLatch latch) throws IOException {
        try { if (!latch.await(10, TimeUnit.SECONDS)) throw new IOException("nothing within 10 s"); }
        catch (InterruptedException error) { throw new IOException(error); }
    }

    private static void same(String got, String want, String what) { check(want.equals(got), what + ": " + got + ", not " + want); }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
