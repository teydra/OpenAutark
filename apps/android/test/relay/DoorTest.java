// Owns: a phone with no reachable address gets an introduced direct channel, not a tunnel
// to ask for a port on. Exercise the real connection loop, a fake RTC engine and loopback signalling.
package com.teydralab.autark.android.relay;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

public final class DoorTest {
    /** What must come within this, on a loaded machine too. */
    private static final long MUST_MS = 15_000;
    private static final Supplier<List<int[]>> WIFI = () -> net("127.0.0.1", 24), NONE = Collections::emptyList;
    private static int assertions;

    public static void main(String[] args) throws Exception {
        long[] steps = DirectAgain.steps;
        Supplier<List<int[]>> nets = Door.nets;
        DirectAgain.steps = new long[] { 150, 150, 150, 150 };
        try {
            whatMayBeDialed();
            noWallClock();
            Door.nets = WIFI;
            for (boolean company : new boolean[] { false, true }) introduced(company);
            networkChange();
            unreachableAddress();
            leaveOnly();
        } finally { DirectAgain.steps = steps; Door.nets = nets; }
        System.out.println(assertions + " door assertions passed.");
    }

    /** Plain http, an IPv4 address inside a network asked with, a port and nothing more; at most four; the networks each once. */
    private static void whatMayBeDialed() {
        List<int[]> asked = net("192.168.1.23", 24);
        List<Object> all = Arrays.<Object>asList("http://192.168.1.7:41234", "http://192.168.1.7:41234", "http://192.168.2.7:41234", "https://192.168.1.7:41234", "http://192.168.1.7", "http://192.168.1.7:0",
                "http://192.168.1.7:41234/x", "http://192.168.1.7:41234?to=1", "http://me@192.168.1.7:41234", "http://192.168.001.7:41234", "http://phone:41234", "http://[fe80::1]:41234", "http://127.0.0.1:41234",
                "ws://192.168.1.7:41234", "http://192.168.1.7:99999", "192.168.1.7:41234", 7, null, "http://192.168.1.8:41234");
        check(Door.addresses(Json.map("addresses", all), asked).equals(Arrays.asList("http://192.168.1.7:41234", "http://192.168.1.8:41234")), "only what the question asked for: " + Door.addresses(Json.map("addresses", all), asked));
        List<Object> many = new ArrayList<>();
        for (int i = 1; i <= 9; i++) many.add("http://192.168.1." + i + ":41234");
        check(Door.addresses(Json.map("addresses", many), asked).equals(many.subList(0, 4)), "at most four addresses are dialed");
        check(Door.addresses(Json.map("ok", true), asked).isEmpty() && Door.addresses(null, asked).isEmpty() && Door.addresses(Json.map("addresses", "http://192.168.1.7:1"), asked).isEmpty(), "an answer of another shape names nothing");
        check(Door.addresses(Json.map("addresses", all), net("10.0.7.9", 0)).isEmpty(), "a network the question leaves out as too wide lets nothing in");
        List<int[]> own = new ArrayList<>(net("192.168.1.23", 24));
        own.addAll(net("10.0.7.9", 20));
        own.addAll(net("192.168.1.24", 24));
        own.addAll(net("10.0.7.9", 0));
        check(Door.names(own).equals(Arrays.asList("10.0.0.0/20", "192.168.1.0/24")), "the networks as the question names them: " + Door.names(own));
        check(Door.names(NONE.get()).isEmpty(), "no network, no name");
        check(Door.forMs(Json.map("forMs", 600_000)) == 20_000 && Door.forMs(Json.map()) == 20_000 && Door.forMs(Json.map("forMs", 700)) == 700 && Door.forMs(Json.map("forMs", -1)) == 0, "an answered port counts as open for 20 s at most, whatever the answer says");
        for (String name : new String[] { "wlan0", "wlan1", "swlan0", "ap0", "softap0", "eth0", "ap_br_wlan2" }) check(Door.ownNet(name), name + " is a network of this phone's own");
        for (String name : new String[] { "rmnet0", "rmnet_data1", "ccmni0", "tun0", "lo", "dummy0", "p2p-wlan0-0", "v4-rmnet_data0", "wlan" }) check(!Door.ownNet(name), name + " is none");
    }

    /** A clock that is set back would postpone the next direct try, for as long: Door and DirectAgain's steps read none that can be set. */
    private static void noWallClock() throws Exception {
        String door = source("Door.java");
        check(door.contains("System.nanoTime()") && !door.contains("currentTimeMillis"), "Door measures its times on a clock nobody can set");
        String loop = source("PhoneConnection.java").replaceAll("directAgain\\.(now|reset|stood)\\(\\)", ""); // these three take no time
        int calls = loop.split("directAgain\\.", -1).length - 1, onDoors = loop.split("directAgain\\.\\w+\\(Door\\.nowMs\\(\\)\\)", -1).length - 1;
        check(calls > 0 && calls == onDoors, "the steps to the next direct try run on the same clock: " + onDoors + " of " + calls + " calls");
    }

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/relay", file)), StandardCharsets.UTF_8);
    }

    /** Even a peer that would answer the old request must never see it. A broken channel gets a fresh introduction. */
    private static void introduced(boolean company) throws Exception {
        try (Try t = new Try(company, company ? new FakeMeeting.Pc(Crypto.newSeed()) : null);
                FakePeer port = new FakePeer(t.pc.seed)) {
            t.pc.answers = call -> "direct.open".equals(call.get("method"))
                    ? Json.map("result", Json.map("addresses", Collections.singletonList("http://127.0.0.1:" + port.port()), "forMs", 20_000))
                    : Json.map("result", Json.map("ok", true));
            t.start();
            t.linked(1);
            check(t.pc.fp.equals(t.connection.usedPc()), "linked to the intended phone");
            t.meeting.cut(t.pc);
            t.linked(2);
            check(t.states.equals(Arrays.asList("false", "true", "false", "true")), "one reconnect: " + t.states);
            check(port.came.get() == 0, "no second socket to the advertised port");
        }
    }

    /** No local network on arrival. Adding Wi-Fi does not start a search for a better route. */
    private static void networkChange() throws Exception {
        Door.nets = NONE;
        try (Try t = new Try()) {
            t.start();
            t.linked(1);
            PeerChannel before = t.connection.used();
            Door.nets = WIFI;
            t.connection.check();
            Thread.sleep(800); // several shortened retry steps
            t.linked(1);
            check(t.connection.used() == before, "the live direct channel stays");
        } finally { Door.nets = WIFI; }
    }

    /** A known address misses. Once introduced, the phone does not retry the address beside a live channel. */
    private static void unreachableAddress() throws Exception {
        int free;
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { free = probe.getLocalPort(); }
        try (Try t = new Try("http://127.0.0.1:" + free)) {
            t.start();
            t.linked(1);
            try (FakePeer back = new FakePeer(t.pc.seed, free)) {
                Thread.sleep(800);
                t.linked(1);
                check(back.came.get() == 0, "no retry while already direct");
            }
        }
    }

    private static void leaveOnly() throws Exception {
        try (Try t = new Try()) {
            long end = System.currentTimeMillis() + 3_000;
            LeaveTeller.look(t.paired, MUST_MS, 600, () -> System.currentTimeMillis() < end, answer -> {}, line -> {});
            check(t.pc.channels.get() == 1 && t.questions() == 0, "a link that only looks for a leave asks nothing");
        }
    }

    /** One phone with a page, a meeting server and a device behind it; the page makes one call each time its link comes up. */
    private static final class Try implements AutoCloseable {
        final FakeMeeting meeting = new FakeMeeting();
        final FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
        final List<String> said = Collections.synchronizedList(new ArrayList<>()), states = Collections.synchronizedList(new ArrayList<>());
        final PhoneConnection.Paired paired;
        final PhoneConnection connection;
        Try(String... addresses) throws Exception { this(false, null, addresses); }

        /** With `ofCompany` the phone does not pin the device: the meeting server shows it with the company's certificate. `second` is pinned too, and offline. */
        Try(boolean ofCompany, FakeMeeting.Pc second, String... addresses) throws Exception {
            Route.forget();
            byte[] companySeed = Crypto.newSeed(), seed = Crypto.newSeed();
            if (ofCompany) pc.cert = cert(companySeed, 2, pc.pub);
            meeting.online(pc);
            List<PhoneConnection.Pc> pcs = new ArrayList<>();
            if (!ofCompany) pcs.add(new PhoneConnection.Pc(pc.fp, pc.pub, "Phone A", "dev_a", Arrays.asList(addresses)));
            if (second != null) pcs.add(second.pinned());
            paired = new PhoneConnection.Paired(meeting.url(), Crypto.b64url(seed), "dev_phone", pcs, ofCompany ? member(companySeed, seed) : null);
            connection = new PhoneConnection(paired, new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) { said.add(connected + " " + text); }
                @Override public void log(String line) { said.add(line); }
            });
            PageLink link = connection.pageLink();
            link.attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) {}
                @Override public void state(boolean up, String name) {
                    states.add(String.valueOf(up));
                    if (up) link.fromPage(Json.map("id", 1, "method", "page.call", "params", Json.map()));
                }
            });
        }

        void start() { connection.start(); }

        long count(String method) { return pc.calls.stream().filter(call -> method.equals(call.get("method"))).count(); }

        long questions() { return count("direct.open"); }

        void linked(int n) throws Exception {
            check(until(() -> count("page.call") >= n), "page call " + n + " reached the peer: " + said);
            PeerChannel used = connection.used();
            check(used != null && used.direct() && !used.isClosed(), "the page starts directly");
            check(meeting.introductions.get() == n && pc.channels.get() == n, "one introduction per channel");
            check(questions() == 0, "no direct.open: " + pc.calls);
        }

        @Override public void close() throws java.io.IOException { connection.stop(); meeting.close(); }
    }

    /** This phone's place in the company of `companySeed`, and the certificate the company gives a device. */
    private static Membership member(byte[] companySeed, byte[] phoneSeed) throws Exception {
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        return Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "k"), "name", "Test Lab"), "cert", cert(companySeed, 3, phone),
                "row", Json.map("user", Json.map("name", "Ana", "ref", "per_other"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y"),
                "me", Json.map("user", 2, "device", 3)))), phone);
    }

    private static Map<String, Object> cert(byte[] companySeed, int device, String key) {
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed));
        return Json.map("company", company, "device", device, "user", 2, "key", key, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, device, 2, key)))));
    }

    private static List<int[]> net(String ip, int prefix) { return Collections.singletonList(new int[] { DirectPipe.ipv4("http://" + ip + ":1"), prefix }); }

    private static boolean until(BooleanSupplier done) throws InterruptedException {
        long end = System.currentTimeMillis() + MUST_MS;
        while (!done.getAsBoolean()) {
            if (System.currentTimeMillis() > end) return false;
            Thread.sleep(15);
        }
        return true;
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
