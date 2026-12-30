// Owns: the same Wi-Fi first (25.12.2026, Known), on a host JVM over real sockets: a pretend meeting server (FakeMeeting, or one that
// hangs or refuses) and the PC's own port (FakePeer) at an address the phone kept. A server that does not list the PC, one that is
// off, one that hangs, a PC too busy to answer at once, one that comes later, a phone on another network: a direct channel opens
// without waiting the server out; one that missed its first try is back on the direct way within seconds; a PC the server lists gets
// one channel, not two; one that is not there still gets its data channel at once and is not dialed without end; a stranger at the kept
// address gets no channel and learns nothing about the company.
// Never: a real phone or Wi-Fi (the emulator jobs do that).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

public final class LanFirstTest {
    /** What must come within this, on a loaded machine too. A server that hangs is given up after 15 s (WebSocketClient): SOON is well before that. */
    private static final long MUST_MS = 20_000, SOON_MS = 9_000;
    private static final List<int[]> HOME = Collections.singletonList(new int[] { DirectPipe.ipv4("http://127.0.0.1:1"), 24 });
    static int assertions;

    public static void main(String[] args) throws Exception {
        run(LanFirstTest.class, args, cases());
        System.out.println(assertions + " same-Wi-Fi-first assertions passed.");
    }

    /** Without an argument every case in a JVM of its own (apart). With names those cases here, with `each` all of them: one says how it went, and the next one runs all the same. */
    static void run(Class<?> test, String[] args, Map<String, Case> cases) throws Exception {
        if (args.length == 0) { apart(test, cases.keySet()); return; }
        Supplier<List<int[]>> nets = Door.nets;
        long[] steps = DirectAgain.steps, soon = DirectAgain.soon;
        long stood = Known.stoodMs;
        List<String> named = java.util.Arrays.asList(args), red = new ArrayList<>();
        try {
            for (Map.Entry<String, Case> one : cases.entrySet()) {
                if (!named.contains("each") && !named.contains(one.getKey())) continue;
                DirectAgain.steps = steps;
                DirectAgain.soon = soon;
                Known.stoodMs = stood;
                Route.forget();
                try { one.getValue().run(); }
                catch (AssertionError failed) { red.add(one.getKey()); System.out.println("RED " + one.getKey() + ": " + failed.getMessage()); continue; }
                System.out.println("green " + one.getKey());
            }
        } finally { Door.nets = nets; DirectAgain.steps = steps; DirectAgain.soon = soon; Known.stoodMs = stood; }
        if (!red.isEmpty()) throw new AssertionError("red: " + red);
    }

    /** The cases wait for real seconds, one after another for four minutes, and set the app's statics: so each has a JVM of its own, four at a time. */
    private static void apart(Class<?> test, java.util.Set<String> names) throws Exception {
        java.util.concurrent.ExecutorService four = java.util.concurrent.Executors.newFixedThreadPool(4);
        try {
            Map<String, java.util.concurrent.Future<String>> runs = new java.util.LinkedHashMap<>();
            for (String name : names) runs.put(name, four.submit(() -> alone(test, name)));
            List<String> red = new ArrayList<>();
            for (Map.Entry<String, java.util.concurrent.Future<String>> one : runs.entrySet()) {
                String said = one.getValue().get();
                java.util.regex.Matcher passed = java.util.regex.Pattern.compile("(?m)^(\\d+) .*assertions passed").matcher(said);
                if (passed.find()) assertions += Integer.parseInt(passed.group(1));
                else { red.add(one.getKey()); System.out.println(said); }
            }
            if (!red.isEmpty()) throw new AssertionError("red: " + red);
        } finally { four.shutdownNow(); }
    }

    /** What the JVM of one case printed. */
    private static String alone(Class<?> test, String name) throws Exception {
        Process run = new ProcessBuilder(System.getProperty("java.home") + "/bin/java", "-Xmx96m", "-cp", System.getProperty("java.class.path"), test.getName(), name).redirectErrorStream(true).start();
        RelayLink.LATER.schedule(run::destroyForcibly, 120, java.util.concurrent.TimeUnit.SECONDS);
        try (java.io.InputStream out = run.getInputStream()) { return name + ":\n" + new String(out.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8); }
    }

    interface Case { void run() throws Exception; }

    private static Map<String, Case> cases() {
        Map<String, Case> out = new java.util.LinkedHashMap<>();
        out.put("unlisted", LanFirstTest::unlisted);
        out.put("unlistedComesLater", LanFirstTest::unlistedComesLater);
        out.put("serverHangs", LanFirstTest::serverHangs);
        out.put("serverHangsElsewhere", LanFirstTest::serverHangsElsewhere);
        out.put("serverRefuses", LanFirstTest::serverRefuses);
        out.put("busyPc", LanFirstTest::busyPc);
        out.put("channelEndsWhileTheServerHangs", LanFirstTest::channelEndsWhileTheServerHangs);
        out.put("listed", LanFirstTest::listed);
        out.put("notThere", LanFirstTest::notThere);
        out.put("notWithoutEnd", LanFirstTest::notWithoutEnd);
        out.put("backAtHome", LanFirstTest::backAtHome);
        out.put("backUnlisted", LanFirstTest::backUnlisted);
        out.put("backWhereItWasDirect", LanFirstTest::backWhereItWasDirect);
        out.put("strangerWithoutTheServer", LanFirstTest::strangerWithoutTheServer);
        out.put("strangerBesideTheServer", LanFirstTest::strangerBesideTheServer);
        out.put("stopWhileTheServerHangs", LanFirstTest::stopWhileTheServerHangs);
        return out;
    }

    /** The server is there and does not show the PC as online: the PC is dialed on its address all the same, in this Wi-Fi or not. */
    private static void unlisted() throws Exception {
        for (boolean home : new boolean[] { true, false }) {
            try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), home)) {
                t.peer();
                t.connection.start();
                check(until(SOON_MS, t::direct), "a PC the server does not list is reached directly (in its Wi-Fi: " + home + "): " + t.said);
                check(until(MUST_MS, () -> meeting.registered.get() == 1), "and the server knows the phone all the same");
                check(meeting.introductions.get() == 0, "without a data channel");
            }
        }
    }

    /** It was not there on the first try: the next one finds it, and coming back to the app asks at once. */
    private static void unlistedComesLater() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), false)) {
            t.connection.start();
            check(until(MUST_MS, () -> new ArrayList<>(t.said).stream().anyMatch(line -> line.contains("No device of the company is online"))), "nobody is there: " + t.said);
            Thread.sleep(500);
            t.peer();
            t.connection.check();
            check(until(SOON_MS, t::direct), "the PC came, and the phone was taken out again: " + t.said);
        }
    }

    /** The server's machine takes the socket and says nothing – the longest wait a phone had, 15 s and more. */
    private static void serverHangs() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), true)) {
            t.peer();
            t.connection.start();
            check(until(SOON_MS, t::direct), "the PC in the same Wi-Fi does not wait for the server: " + t.said);
        }
    }

    /** On another network (mobile data, a VPN) the server comes first, for as long as it usually needs. */
    private static void serverHangsElsewhere() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), false)) {
            FakePeer peer = t.peer();
            t.connection.start();
            Thread.sleep(Known.SERVER_MS - 1_500);
            check(peer.came.get() == 0, "nothing goes to a kept address of another network before the server is late");
            check(until(SOON_MS, t::direct), "then the PC is dialed without it: " + t.said);
        }
    }

    /** A switched-off server refuses at once, again and again: the direct channel stands and stays. */
    private static void serverRefuses() throws Exception {
        try (Try t = new Try("ws://127.0.0.1:" + freePort() + "/relay", true)) {
            FakePeer peer = t.peer();
            t.connection.start();
            check(until(SOON_MS, t::direct), "the PC is there, the server is not: " + t.said);
            Thread.sleep(2_500); // two more tries for the server
            check(t.direct() && peer.stood.get() == 1, "one channel, and the tries for the server leave it alone");
        }
    }

    /** The PC is too busy to answer within the short time a direct try has beside the server: it gets a longer one. */
    private static void busyPc() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), true)) {
            t.peer().welcomeAfterMs = 3_500;
            t.connection.start();
            check(until(MUST_MS - 6_000, t::direct), "a busy PC is waited for: " + t.said);
        }
    }

    /** The channel ends while the phone still tries the server: it is replaced without the server too. */
    private static void channelEndsWhileTheServerHangs() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), true)) {
            FakePeer peer = t.peer();
            t.connection.start();
            check(until(SOON_MS, t::direct), "the channel stands: " + t.said);
            Thread.sleep(PcLinks.SHORT_LIVED_MS + 200); // one that ends sooner is a flap and has its own pause
            peer.drop();
            check(until(4_000, () -> peer.stood.get() == 2 && t.direct()), "it is back at once: " + t.said);
        }
    }

    /** The usual case, everything there: one channel, direct, and nothing dialed twice. */
    private static void listed() throws Exception {
        for (boolean home : new boolean[] { true, false }) {
            try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), home)) {
                FakePeer peer = t.peer();
                meeting.online(t.pc);
                t.connection.start();
                check(until(SOON_MS, t::direct) && until(MUST_MS, () -> meeting.registered.get() == 1), "the PC is reached: " + t.said);
                Thread.sleep(1_500);
                check(peer.stood.get() == 1 && peer.dialed.get() == 1 && meeting.introductions.get() == 0, "with one channel (in its Wi-Fi: " + home + "): " + peer.dialed + " dialed, " + meeting.introductions + " introductions");
                check(t.states.indexOf("true") == t.states.size() - 1, "and the page came up once and stayed: " + t.states);
            }
        }
    }

    /** Nothing at the kept address (the PC is elsewhere): the data channel opens as soon as before. */
    private static void notThere() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), true)) {
            meeting.online(t.pc);
            t.connection.start();
            check(until(4_000, () -> t.up() && t.pc.channels.get() == 1), "the data channel opens at once: " + t.said);
        }
    }

    /** A PC that is switched off is not dialed again and again while the phone lies there: once, the quick tries, and then on DirectAgain's steps. */
    private static void notWithoutEnd() throws Exception {
        DirectAgain.soon = new long[] { 500 }; // the real ones are 5 s, 10 s and 20 s
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), true)) {
            FakePeer peer = t.peer();
            peer.upgrades = false;
            t.connection.start();
            check(until(MUST_MS, () -> meeting.registered.get() == 1 && peer.came.get() > 0), "it was dialed: " + t.said);
            Thread.sleep(2 * Route.UPGRADE_MS + 2_500);
            int came = peer.came.get();
            check(came <= 4, "at most once beside the server, once more soon after (an address can take two sockets): " + came);
            Thread.sleep(4_000);
            check(peer.came.get() == came, "and then it rests: " + peer.came.get());
        }
    }

    /** The PC in this Wi-Fi was too busy for the first try: WebRTC already carries the page; no second route is needed. */
    private static void backAtHome() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), true)) {
            FakePeer peer = t.peer();
            peer.upgrades = false;
            meeting.online(t.pc);
            t.connection.start();
            check(until(MUST_MS, () -> t.up() && t.pc.channels.get() == 1), "the page has the data channel: " + t.said);
            peer.upgrades = true;
            t.connection.check();
            Thread.sleep(500);
            check(t.up() && t.connection.used().direct() && t.pc.channels.get() == 1 && peer.stood.get() == 0,
                    "no LAN upgrade of an already direct connection: " + t.said);
        }
    }

    /** The same while the server does not list it: there is no data channel to ride meanwhile. */
    private static void backUnlisted() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), true)) {
            FakePeer peer = t.peer();
            peer.upgrades = false;
            t.connection.start();
            check(until(MUST_MS, () -> meeting.registered.get() == 1 && peer.came.get() > 0), "it was dialed: " + t.said);
            Thread.sleep(Route.DIRECT_MS + 500); // that dial has missed, and the server's link stands since
            peer.upgrades = true;
            check(until(SOON_MS, t::direct), "the PC is back at work, and so is the channel: " + t.said);
        }
    }

    /** No address of this phone's own network (a tailnet): the PC was reached directly until a moment ago, and its app started anew. */
    private static void backWhereItWasDirect() throws Exception {
        Known.stoodMs = PcLinks.SHORT_LIVED_MS; // the real one is a minute
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), false)) {
            FakePeer peer = t.peer();
            meeting.online(t.pc);
            t.connection.start();
            check(until(SOON_MS, t::direct), "the channel stands: " + t.said);
            Thread.sleep(PcLinks.SHORT_LIVED_MS + 200);
            peer.upgrades = false;
            peer.drop();
            check(until(MUST_MS, () -> t.up() && t.pc.channels.get() == 1), "the page has the data channel: " + t.said);
            peer.upgrades = true;
            t.connection.check();
            Thread.sleep(500);
            check(t.up() && t.connection.used().direct() && t.pc.channels.get() == 1 && peer.stood.get() == 1,
                    "no LAN upgrade of an already direct connection: " + t.said);
        }
    }

    /** 192.168.178.20 in a friend's Wi-Fi is somebody else's device: no channel, and nothing but the hello every PC gets. */
    private static void strangerWithoutTheServer() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), true, true)) {
            stranger(t, () -> true);
        }
    }

    /** The same with the server there, which does not list the PC; once it does, the data channel to the real one opens. */
    private static void strangerBesideTheServer() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); Try t = new Try(meeting.url(), true, true)) {
            stranger(t, () -> meeting.registered.get() == 1);
            meeting.online(t.pc);
            check(until(MUST_MS, () -> t.up() && t.pc.channels.get() == 1), "the known PC is reached after introduction: " + t.said);
        }
    }

    private static void stranger(Try t, BooleanSupplier server) throws Exception {
        FakePeer stranger = t.at(new FakePeer(Crypto.newSeed(), t.address));
        t.connection.start();
        check(until(MUST_MS, () -> server.getAsBoolean() && !stranger.hellos.isEmpty()), "the stranger is asked who it is: " + t.said);
        Thread.sleep(2_000);
        check(stranger.stood.get() == 0 && stranger.frames.isEmpty(), "it gets no proof and no frame");
        check(t.connection.usedPc() == null && !t.said.contains("true Phone A"), "and the phone has no channel: " + t.said);
        for (Map<String, Object> hello : stranger.hellos) plain(t, hello);
    }

    /** A hello as anyone may read it. */
    static void plain(Try t, Map<String, Object> hello) {
        check(hello.keySet().equals(new java.util.HashSet<>(java.util.Arrays.asList("t", "v", "p", "id", "pub", "eph", "n"))), "the hello names nothing else: " + hello.keySet());
        String text = Json.write(hello);
        for (String secret : new String[] { t.seed, t.company, "Teydra Lab", "Ana", "Pixel" }) check(!text.contains(secret), "no key, company or person in it");
    }

    /** The app closes (or changes the company) while the try for the server runs. */
    private static void stopWhileTheServerHangs() throws Exception {
        try (ServerSocket silent = silent(); Try t = new Try(url(silent), true)) {
            t.connection.start();
            Thread.sleep(600);
            t.connection.stop();
            check(until(3_000, () -> Thread.getAllStackTraces().keySet().stream().noneMatch(one -> one.isAlive() && one.getName().equals("autark-connection"))), "the connection ends with it, not after the server's 15 s");
        }
    }

    // --- the rig ---

    /** A phone with one PC, whose kept address is a port of 127.0.0.1 where nothing listens before peer(); `home`: the phone is on that network. */
    static final class Try implements AutoCloseable {
        final FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
        final List<String> said = Collections.synchronizedList(new ArrayList<>()), states = Collections.synchronizedList(new ArrayList<>());
        final String seed = Crypto.b64url(Crypto.newSeed());
        final String company;
        final int address = freePort();
        final PhoneConnection connection;
        private FakePeer peer;

        Try(String server, boolean home) throws Exception { this(server, home, false); }

        Try(String server, boolean home, boolean joined) throws Exception {
            Door.nets = home ? () -> HOME : Collections::emptyList;
            byte[] companySeed = Crypto.newSeed();
            company = Crypto.b64url(Crypto.ed25519Public(companySeed));
            List<PhoneConnection.Pc> pcs = Collections.singletonList(new PhoneConnection.Pc(pc.fp, pc.pub, "Phone A", "dev_a", Collections.singletonList("http://127.0.0.1:" + address)));
            connection = new PhoneConnection(joined ? new PhoneConnection.Paired(server, seed, "dev_phone", pcs, member(companySeed, company, Crypto.b64url(Crypto.ed25519Public(Crypto.fromB64url(seed)))))
                    : new PhoneConnection.Paired(server, seed, "dev_phone", pcs), new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) { said.add(connected + " " + text); }
                @Override public void log(String line) { said.add(line); }
            });
            connection.pageLink().attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) {}
                @Override public void state(boolean up, String name) { states.add(String.valueOf(up)); }
            });
        }

        FakePeer peer() throws IOException { return at(new FakePeer(pc.seed, address)); }

        FakePeer at(FakePeer one) { return peer = one; }

        boolean up() { return pc.fp.equals(connection.usedPc()); }

        /** The page is carried by a channel on the PC's own port. */
        boolean direct() { return up() && peer != null && peer.stood.get() > 0 && pc.channels.get() == 0; }

        @Override public void close() throws IOException {
            connection.stop();
            if (peer != null) peer.close();
        }
    }

    private static Membership member(byte[] companySeed, String company, String phone) {
        Map<String, Object> cert = Json.map("company", company, "device", 3, "user", 2, "key", phone, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, 3, 2, phone)))));
        Map<String, Object> row = Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y");
        Membership out = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company), "name", "Teydra Lab"), "cert", cert, "row", row, "me", Json.map("user", 2, "device", 3)))), phone);
        check(out != null, "the phone is a member of the company");
        return out;
    }

    /** A machine that takes the socket and never answers. */
    private static ServerSocket silent() throws IOException { return new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")); }

    private static String url(ServerSocket server) { return "ws://127.0.0.1:" + server.getLocalPort() + "/relay"; }

    private static int freePort() throws IOException {
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { return probe.getLocalPort(); }
    }

    static boolean until(long ms, BooleanSupplier done) throws InterruptedException {
        long end = System.nanoTime() + ms * 1_000_000;
        while (!done.getAsBoolean()) {
            if (System.nanoTime() > end) return false;
            Thread.sleep(15);
        }
        return true;
    }

    static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
