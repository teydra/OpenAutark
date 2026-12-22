// Owns: the browser's answer to a plan's sign-in on a host JVM (task 2.1.110): the listener takes the one answer that carries
// this sign-in's state and path, hands its query on untouched, passes a refusal on too, leaves everything else at a 404, says
// what happened without the code on its page, holds its port only while it runs, and refuses a port another app holds.
// Never: a browser or Android's way back (an emulator does that).
package com.teydralab.autark.android.relay;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

public final class SignInReturnTest {
    private static final String STATE = "s1234567890abcdef";
    private static final String BACK = "intent://openautark.com/pair#Intent;scheme=https;package=com.example;end";
    private static int assertions;

    public static void main(String[] args) throws Exception {
        answers();
        foreign();
        refused();
        silent();
        port();
        shape();
        System.out.println("SignInReturnTest: " + assertions + " assertions passed");
    }

    private static void answers() throws Exception {
        BlockingQueue<String> heard = new LinkedBlockingQueue<>();
        SignInReturn listener = new SignInReturn(0, "/callback", STATE, BACK, heard::add);
        try {
            String query = "code=a%2Fb%23c&state=" + STATE;
            String page = get(listener.port(), "GET /callback?" + query + " HTTP/1.1");
            check(query.equals(heard.poll(5, TimeUnit.SECONDS)), "the query arrives as the browser sent it");
            check(page.startsWith("HTTP/1.1 200 OK") && page.contains("Confirmed") && page.contains("href=\"" + BACK + "\""), "the browser's page says so and leads back");
            check(!page.contains("a%2Fb") && !page.contains("a/b#c") && !page.contains(STATE), "the page never repeats the code or the state");
            check(page.contains("Cache-Control: no-store") && page.contains("Referrer-Policy: no-referrer"), "nothing of it is kept or passed on");
            get(listener.port(), "GET /callback?" + query + " HTTP/1.1");
            check(query.equals(heard.poll(5, TimeUnit.SECONDS)), "a reloaded page hands the same answer on again");
            String longer = "state=" + STATE + "%23extra&code=x";
            get(listener.port(), "GET /callback?" + longer + " HTTP/1.1");
            check(longer.equals(heard.poll(5, TimeUnit.SECONDS)), "a state the provider appended to is still this sign-in's");
        } finally { listener.close(); }
    }

    private static void foreign() throws Exception {
        BlockingQueue<String> heard = new LinkedBlockingQueue<>();
        SignInReturn listener = new SignInReturn(0, "/auth/callback", STATE, BACK, heard::add);
        try {
            for (String line : new String[] {
                    "GET /auth/callback?code=x&state=another-sign-in-0001 HTTP/1.1", "GET /auth/callback?code=x HTTP/1.1", "GET /auth/callback?state=" + STATE + " HTTP/1.1",
                    "GET /auth/callback HTTP/1.1", "GET /callback?code=x&state=" + STATE + " HTTP/1.1", "GET /favicon.ico HTTP/1.1",
                    "POST /auth/callback?code=x&state=" + STATE + " HTTP/1.1", "GET /auth/callback?code=%zz&state=" + STATE + " HTTP/1.1", "nonsense" })
                check(get(listener.port(), line).startsWith("HTTP/1.1 404"), "not this sign-in's answer: " + line.replace(STATE, "…"));
            check(heard.poll(200, TimeUnit.MILLISECONDS) == null, "and none of it is handed on");
        } finally { listener.close(); }
    }

    private static void refused() throws Exception {
        BlockingQueue<String> heard = new LinkedBlockingQueue<>();
        SignInReturn listener = new SignInReturn(0, "/callback", STATE, null, heard::add);
        try {
            String page = get(listener.port(), "GET /callback?error=access_denied&state=" + STATE + " HTTP/1.1");
            check(("error=access_denied&state=" + STATE).equals(heard.poll(5, TimeUnit.SECONDS)), "the person's no reaches the PC, so its wait ends");
            check(page.contains("Not signed in") && !page.contains("Confirmed") && !page.contains("<a "), "the page says no, and no link without an address");
        } finally { listener.close(); }
    }

    /** A browser opens connections ahead that it never uses: they hold nothing up. */
    private static void silent() throws Exception {
        BlockingQueue<String> heard = new LinkedBlockingQueue<>();
        SignInReturn listener = new SignInReturn(0, "/callback", STATE, BACK, heard::add);
        try (Socket idle = new Socket(InetAddress.getByName("127.0.0.1"), listener.port())) {
            get(listener.port(), "GET /callback?code=x&state=" + STATE + " HTTP/1.1");
            check(heard.poll(5, TimeUnit.SECONDS) != null && idle.isConnected(), "an idle connection does not keep the answer waiting");
            // a browser that tries https first hears "no" at once, not after the socket's own patience
            try (Socket tls = new Socket(InetAddress.getByName("127.0.0.1"), listener.port())) {
                tls.setSoTimeout(5_000);
                tls.getOutputStream().write(0x16);
                check(tls.getInputStream().read() == 'H', "a handshake is answered at once");
            }
        } finally { listener.close(); }
    }

    private static void port() throws Exception {
        SignInReturn first = new SignInReturn(0, "/callback", STATE, BACK, (query) -> {});
        int port = first.port();
        first.close();
        SignInReturn again = new SignInReturn(port, "/callback", STATE, BACK, (query) -> {});
        check(again.port() == port, "the port is free again once the sign-in ended");
        again.close();
        try (ServerSocket other = new ServerSocket()) {
            other.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0));
            boolean threw = false;
            try { new SignInReturn(other.getLocalPort(), "/callback", STATE, BACK, (query) -> {}).close(); } catch (IOException taken) { threw = true; }
            check(threw, "a port another app holds is said at once");
        }
    }

    private static void shape() {
        for (String[] bad : new String[][] { { null, STATE }, { "callback", STATE }, { "/callback", null }, { "/callback", "short" } }) {
            boolean threw = false;
            try { new SignInReturn(0, bad[0], bad[1], BACK, (query) -> {}).close(); } catch (IOException refused) { threw = true; }
            check(threw, "a sign-in without a path or a real state is not listened for");
        }
        check("a b".equals(SignInReturn.param("x=1&code=a+b", "code")) && SignInReturn.param("code=", "code") == null && SignInReturn.param("mycode=1", "code") == null, "query values by their whole name");
    }

    private static String get(int port, String line) throws IOException {
        try (Socket socket = new Socket(InetAddress.getByName("127.0.0.1"), port)) {
            socket.setSoTimeout(5_000);
            socket.getOutputStream().write((line + "\r\nHost: localhost\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            InputStream in = socket.getInputStream();
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            byte[] part = new byte[4096];
            for (int n; (n = in.read(part)) > 0; ) all.write(part, 0, n);
            return new String(all.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
