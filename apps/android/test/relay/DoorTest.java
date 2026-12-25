// Owns: the way from the tunnel to another phone that holds Autark (24.12.2026, Door) on a host JVM, over real sockets: a pretend
// meeting server (FakeMeeting), a pretend runtime behind it that answers `direct.open`, and its port (FakePeer). Asked once and
// linked with the page told nothing; an empty answer, an older runtime, a silent one; the stop after three questions and what ends
// it; what an answer may name and how long it counts; the small tunnel kept from the page until the answer is in, its end meanwhile,
// one time limit for answer and dial, no other device opened beside it, an answer too late for a dial, that port dialed before another
// device is opened; a port that takes the socket and says nothing; a network that comes after the tunnel; a device
// of the company the phone does not pin; who is never asked; and a device with addresses, for which nothing changed.
// Never: a real phone, Wi-Fi or hotspot (two emulators do that), or the runtime's side of the port.
package com.teydralab.autark.android.relay;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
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
import java.util.function.Function;
import java.util.function.Supplier;

public final class DoorTest {
    /** What must come within this, on a loaded machine too. */
    private static final long MUST_MS = 15_000;
    private static final Supplier<List<int[]>> WIFI = () -> net("127.0.0.1", 24), OTHER_WIFI = () -> net("127.0.0.1", 16), NONE = Collections::emptyList;
    private static int assertions;

    public static void main(String[] args) throws Exception {
        long[] steps = DirectAgain.steps;
        long answer = Door.answerMs, calm = Door.calmMs, handshake = Door.handshakeMs, grace = Leaving.graceMs;
        Supplier<List<int[]>> nets = Door.nets;
        DirectAgain.steps = new long[] { 150, 150, 150, 150 }; // the real ones are 30 s … 5 min
        Leaving.graceMs = 100; // a replaced tunnel closes after 15 s (LeavingTest)
        try {
            whatMayBeDialed();
            noWallClock();
            for (Case one : new Case[] { DoorTest::askedOnceAndLinked, DoorTest::linkEndsAndComesBack, DoorTest::emptyAnswerStops, DoorTest::olderRuntime, DoorTest::outsideIsNotDialed,
                    DoorTest::answerPastItsTime, DoorTest::silentRuntime, DoorTest::silentPort, DoorTest::networkAfterTheTunnel, DoorTest::smallTunnelAsksFirst, DoorTest::smallTunnelLinks,
                    DoorTest::smallTunnelSilent, DoorTest::keptTunnelEnds, DoorTest::smallTunnelOneLimit, DoorTest::smallTunnelBesideSilent, DoorTest::smallTunnelLateAnswer,
                    DoorTest::smallTunnelLateAnswerBesideSilent,
                    DoorTest::ofTheCompany, DoorTest::whoIsNeverAsked, DoorTest::withAddressesAsBefore }) {
                Door.answerMs = answer;
                Door.calmMs = calm;
                Door.handshakeMs = handshake;
                Door.nets = WIFI;
                Route.forget();
                one.run();
            }
        } finally { DirectAgain.steps = steps; Door.answerMs = answer; Door.calmMs = calm; Door.handshakeMs = handshake; Door.nets = nets; Leaving.graceMs = grace; }
        System.out.println(assertions + " door assertions passed.");
    }

    private interface Case { void run() throws Exception; }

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

    /** A clock that is set back would keep the page from its small tunnel, or from the next direct try, for as long: Door and DirectAgain's steps read none that can be set. */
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

    /** One question as the tunnel stands; its answer is dialed, the page moves without hearing of it, the tunnel closes; no address stays or is logged. */
    private static void askedOnceAndLinked() throws Exception {
        try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
            t.answer = call -> opened(port.port());
            t.start();
            check(until(t::direct), "the page moved to the port that was opened: " + t.said);
            check(until(() -> t.meeting.closed.get() == 1), "the tunnel closed after it");
            Thread.sleep(600); // four steps: a second question would be here by now
            check(t.questions() == 1, "asked once: " + t.asked);
            check(t.asked.get(0).get("params").equals(Json.map("nets", Collections.singletonList("127.0.0.0/24"))), "with this phone's own networks: " + t.asked.get(0));
            check(((Number) t.asked.get(0).get("id")).longValue() < 0, "as one of the app's own calls: " + t.asked.get(0));
            check(t.states.equals(Arrays.asList("false", "true")), "the page heard nothing of it, no reload: " + t.states);
            check(port.dialed.get() == 1 && t.meeting.tunnels.get() == 1, "one link and one tunnel: " + port.dialed + ", " + t.meeting.tunnels);
            check(!String.join("\n", t.said).contains(":" + port.port()), "the address is in no line of the log: " + t.said);
            check(!t.connection.paired().pcsJson().toString().contains(String.valueOf(port.port())), "nor with the pairing");
            String won = DirectPipe.url("http://127.0.0.1:" + port.port(), t.pc.fp);
            check("other".equals(Route.ordered(Arrays.asList(Route.keyed("other", () -> null), Route.keyed(won, () -> null))).get(0).key()), "nor among the addresses that last carried a channel");
        }
    }

    /** A direct link that ends: the tunnel comes back and is asked again – not at once when the link was short. */
    private static void linkEndsAndComesBack() throws Exception {
        DirectAgain.steps = new long[] { 2_500, 150, 150, 150 };
        try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
            Door.calmMs = 60_000;
            t.answer = call -> opened(port.port());
            t.start();
            check(until(t::direct), "linked");
            port.drop();
            check(until(() -> t.meeting.tunnels.get() == 2 && t.connection.used() != null && !t.connection.used().direct()), "the tunnel is back");
            Thread.sleep(800);
            check(t.questions() == 1, "a link that ended after a moment is not asked for at once: the page would move back and forth");
            check(until(() -> t.questions() == 2) && until(t::direct), "on the next step it is asked for, and linked");
            Door.calmMs = 0; // as after a link that held
            port.drop();
            long before = System.currentTimeMillis();
            check(until(() -> t.meeting.tunnels.get() == 3) && until(() -> t.questions() == 3), "a new tunnel after a link that held is asked at once");
            check(until(t::direct), "and linked again (" + (System.currentTimeMillis() - before) + " ms)");
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** Empty answers: the page stays on the tunnel, three questions and no more – until the networks change or a new tunnel stands. */
    private static void emptyAnswerStops() throws Exception {
        try (Try t = new Try()) {
            t.answer = call -> Json.map("result", Json.map("addresses", new ArrayList<>(), "forMs", 0));
            t.start();
            check(until(() -> t.questions() == 3), "it asks again on the steps");
            Thread.sleep(1_000);
            t.connection.check();
            Thread.sleep(500);
            check(t.questions() == 3, "three questions in the same networks, then none, a resume included: " + t.questions());
            check(t.tunnelled() && t.states.equals(Arrays.asList("false", "true")) && t.meeting.tunnels.get() == 1, "the page stays on its tunnel and hears nothing: " + t.states);
            Door.nets = OTHER_WIFI;
            check(until(() -> t.questions() == 6), "other networks: asked again");
            check(t.asked.get(5).get("params").equals(Json.map("nets", Collections.singletonList("127.0.0.0/16"))), "with the new ones: " + t.asked.get(5));
            Thread.sleep(700);
            check(t.questions() == 6, "and three times there too: " + t.questions());
            t.meeting.offline(t.pc);
            t.meeting.online(t.pc);
            check(until(() -> t.questions() == 9), "a new tunnel: asked again");
            Thread.sleep(700);
            check(t.questions() == 9, "three times on it: " + t.questions());
        }
    }

    /** An older runtime does not know the question: it hears it once per tunnel. */
    private static void olderRuntime() throws Exception {
        try (Try t = new Try()) {
            t.answer = call -> Json.map("error", Json.map("code", "not_found", "message", "Unknown method."));
            t.start();
            check(until(() -> t.questions() == 1), "asked");
            Thread.sleep(700);
            Door.nets = OTHER_WIFI;
            t.connection.check();
            Thread.sleep(700);
            check(t.questions() == 1 && t.tunnelled(), "not again on this tunnel, whatever changes: " + t.questions());
            t.meeting.offline(t.pc);
            t.meeting.online(t.pc);
            check(until(() -> t.questions() == 2), "a new tunnel may lead to a newer one");
        }
    }

    /** An address outside the networks asked with is not dialed, although something listens there. */
    private static void outsideIsNotDialed() throws Exception {
        AtomicInteger came = new AtomicInteger();
        try (Try t = new Try(); ServerSocket outside = new ServerSocket(0, 5, InetAddress.getByName("127.0.1.1"))) {
            Thread listener = new Thread(() -> { try { for (;;) { Socket one = outside.accept(); came.incrementAndGet(); one.close(); } } catch (java.io.IOException over) { /* the test ends */ } }, "outside");
            listener.setDaemon(true);
            listener.start();
            t.answer = call -> Json.map("result", Json.map("addresses", Collections.singletonList("http://127.0.1.1:" + outside.getLocalPort()), "forMs", 20_000));
            t.start();
            check(until(() -> t.questions() == 3), "asked");
            Thread.sleep(500);
            check(came.get() == 0 && t.tunnelled(), "nothing was dialed there: " + came);
            Door.nets = OTHER_WIFI;
            check(until(() -> came.get() > 0), "the same address inside a network asked with is dialed");
        }
    }

    /** The answer waited while the connection was busy, longer than its port is open: it is not dialed. */
    private static void answerPastItsTime() throws Exception {
        DirectAgain.steps = new long[] { 700, 60_000, 60_000, 60_000 };
        AtomicInteger reads = new AtomicInteger();
        boolean[] over = { false };
        try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
            t.answer = call -> null;
            Door.nets = () -> {
                if (reads.incrementAndGet() == 2) { // the connection's thread, about to ask again: the first answer comes now and is over before it goes on
                    Map<String, Object> late = Json.map("id", t.asked.get(0).get("id"), "result", Json.map("addresses", Collections.singletonList("http://127.0.0.1:" + port.port()), "forMs", 300));
                    t.pc.say.accept(late);
                    sleep(1_500);
                    over[0] = true;
                }
                return WIFI.get();
            };
            t.start();
            check(until(() -> over[0] && t.questions() == 2), "the answer came while the connection was busy, and it asked again: " + t.asked);
            Thread.sleep(700);
            check(port.came.get() == 0 && t.tunnelled(), "a port that closed meanwhile is not dialed: " + port.came);
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** No answer at all: the page has the tunnel at once, the connection goes on, and a late answer still links. */
    private static void silentRuntime() throws Exception {
        DirectAgain.steps = new long[] { 60_000, 60_000, 60_000, 60_000 };
        Door.answerMs = 60_000;
        FakeMeeting.Pc second = new FakeMeeting.Pc(Crypto.newSeed());
        try (Try t = new Try(false, second); FakePeer port = new FakePeer(t.pc.seed)) {
            t.answer = call -> null;
            t.start();
            check(until(() -> t.questions() == 1 && t.up()), "the page is up and the question is out");
            check(t.tunnelled(), "on the tunnel");
            long before = System.currentTimeMillis();
            t.meeting.online(second);
            check(until(() -> second.channels.get() == 1), "another device gets its channel while the answer is out");
            long took = System.currentTimeMillis() - before;
            check(took < 5_000, "the connection's thread does not wait for it (" + took + " ms)");
            Map<String, Object> late = opened(port.port());
            late.put("id", t.asked.get(0).get("id"));
            t.pc.say.accept(late);
            check(until(t::direct), "a late answer still links");
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** A port that takes the socket and never answers the handshake: the connection's thread is free again after a moment, the page stays where it is. */
    private static void silentPort() throws Exception {
        DirectAgain.steps = new long[] { 60_000, 60_000, 60_000, 60_000 };
        Door.handshakeMs = 500;
        FakeMeeting.Pc second = new FakeMeeting.Pc(Crypto.newSeed());
        try (Try t = new Try(false, second); FakePeer port = new FakePeer(t.pc.seed)) {
            port.welcomes = false;
            t.answer = call -> opened(port.port());
            t.start();
            check(until(() -> port.dialed.get() == 1), "dialed");
            long before = System.nanoTime();
            t.meeting.online(second);
            check(until(() -> second.channels.get() == 1), "another device gets its channel");
            long took = (System.nanoTime() - before) / 1_000_000;
            check(took < 3_500, "a silent port holds the connection for the short handshake wait only (" + took + " ms)");
            check(t.tunnelled() && t.states.equals(Arrays.asList("false", "true")), "the page stays on its tunnel and hears nothing: " + t.states);
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** The tunnel stood before this phone had a network of its own: the question of a new tunnel is asked as soon as there is one, not on the next step. */
    private static void networkAfterTheTunnel() throws Exception {
        DirectAgain.steps = new long[] { 60_000, 60_000, 60_000, 60_000 };
        Door.nets = NONE;
        FakeMeeting.Pc second = new FakeMeeting.Pc(Crypto.newSeed());
        try (Try t = new Try(false, second); FakePeer port = new FakePeer(t.pc.seed)) {
            t.answer = call -> opened(port.port());
            t.start();
            check(until(t::up), "up");
            Thread.sleep(500);
            check(t.questions() == 0, "nothing is asked without a network");
            Door.nets = WIFI;
            t.meeting.online(second); // the loop looks again
            check(until(() -> t.questions() == 1) && until(t::direct), "with the Wi-Fi it is asked and linked: " + t.asked);
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** The server's small tunnel, whatever its reason: question and answer are through before the page gets it. Only the spent daily total is told as one. */
    private static void smallTunnelAsksFirst() throws Exception {
        for (String why : new String[] { "quota", "off" }) try (Try t = new Try()) {
            t.meeting.small = true;
            t.meeting.why = why;
            boolean[] upBefore = { false };
            t.answer = call -> {
                sleep(700);
                upBefore[0] |= t.questions() == 1 && t.up();
                return Json.map("result", Json.map("addresses", new ArrayList<>()));
            };
            t.start();
            check(until(t::up), "with an empty answer the page gets the small tunnel");
            check(until(() -> t.pageCalls.size() == 1), "and uses it");
            check(!upBefore[0], "the page waited until the answer was in (held: " + why + ")");
            check("direct.open".equals(t.order.get(0)), "the question was the first call on it: " + t.order);
            check(t.connection.limitUntil() > 0 == "quota".equals(why), "the daily limit is shown for the spent total alone (held: " + why + "): " + t.connection.limitUntil());
            check(t.meeting.tunnels.get() == 1 && t.states.equals(Arrays.asList("false", "true")), "one tunnel, the page heard one start: " + t.states);
            check(t.said.contains("a tunnel opens as a limited one, for small messages only (meeting server: " + why + ")"), "the log says that this tunnel is a limited one, and why: " + t.said);
        }
    }

    /** The small tunnel with an address in the answer: the page starts on the direct link and never touches the tunnel. */
    private static void smallTunnelLinks() throws Exception {
        try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
            t.meeting.small = true;
            t.answer = call -> opened(port.port());
            t.start();
            check(until(t::direct), "the page starts on the direct link");
            check(until(() -> t.meeting.closed.get() == 1), "the small tunnel closed");
            Thread.sleep(500);
            check(t.order.equals(Collections.singletonList("direct.open")), "it carried the question alone: " + t.order);
            check(t.states.equals(Arrays.asList("false", "true")) && t.meeting.tunnels.get() == 1, "one start for the page: " + t.states);
        }
    }

    /** The small tunnel to a silent runtime: the page gets it when the time for the answer is over; one whose tunnel ends meanwhile gets a new one. */
    private static void smallTunnelSilent() throws Exception {
        Door.answerMs = 1_500;
        try (Try t = new Try()) {
            t.meeting.small = true;
            t.answer = call -> null;
            t.start();
            check(until(() -> t.questions() == 1), "asked");
            long asked = System.currentTimeMillis();
            check(!t.up(), "the page waits");
            check(until(t::up) && t.tunnelled(), "a silent runtime does not keep the page waiting");
            long took = System.currentTimeMillis() - asked;
            check(took > 700 && took < 6_000, "it waited the time of an answer, no longer (" + took + " ms)");
        }
        Door.answerMs = 60_000;
        try (Try t = new Try()) {
            t.meeting.small = true;
            t.answer = call -> t.questions() == 1 ? null : Json.map("result", Json.map("addresses", new ArrayList<>()));
            t.start();
            check(until(() -> t.questions() == 1), "asked");
            t.meeting.offline(t.pc);
            t.meeting.online(t.pc);
            check(until(() -> t.meeting.tunnels.get() == 2) && until(t::up), "a kept tunnel that ended is opened again, and the page comes up");
        }
    }

    /** A device whose small tunnels end while they are kept, and that stays online: each end is a failed try, so the next tunnel waits its pause (0.5 s, then 1 s). */
    private static void keptTunnelEnds() throws Exception {
        Door.answerMs = 60_000;
        try (Try t = new Try()) {
            t.meeting.small = true;
            t.answer = call -> null;
            t.start();
            for (int ends = 1; ends <= 2; ends++) {
                int tunnels = ends;
                check(until(() -> t.questions() == tunnels) && t.meeting.tunnels.get() == tunnels, "asked on tunnel " + tunnels + ": " + t.meeting.tunnels);
                long ended = System.nanoTime();
                t.meeting.cut(t.pc);
                check(until(() -> t.meeting.tunnels.get() > tunnels), "after its end comes the next one");
                long took = (System.nanoTime() - ended) / 1_000_000;
                check(took > 400 * tunnels, "not at once, after end " + tunnels + ": " + took + " ms");
            }
            check(!t.up(), "the page got none of them");
        }
    }

    /** The small tunnel and a port that takes the socket and falls silent, before the upgrade or before the welcome: answer and dial have one time limit together. */
    private static void smallTunnelOneLimit() throws Exception {
        for (boolean upgrades : new boolean[] { false, true }) {
            Door.answerMs = 2_500;
            Door.handshakeMs = 15_000;
            try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
                t.meeting.small = true;
                port.upgrades = upgrades;
                port.welcomes = false;
                long[] asked = { 0 };
                t.answer = call -> { if (asked[0] == 0) asked[0] = System.nanoTime(); sleep(200); return opened(port.port()); };
                t.start();
                check(until(t::up) && t.tunnelled(), "the page gets the small tunnel");
                long took = (System.nanoTime() - asked[0]) / 1_000_000;
                check(port.came.get() == 1, "the port was dialed meanwhile: " + port.came);
                check(took < 4_800, "the page waits for answer and dial together no longer than for an answer (" + took + " ms, upgrade " + upgrades + ")");
            }
        }
    }

    /** Beside a kept small tunnel no other device is opened: one that is online and silent would hold the page for its whole handshake. It gets its turn once the page has the tunnel. */
    private static void smallTunnelBesideSilent() throws Exception {
        for (boolean comesLater : new boolean[] { false, true }) {
            Door.answerMs = 2_000;
            FakeMeeting.Pc second = new FakeMeeting.Pc(Crypto.newSeed());
            second.silent = true;
            try (Try t = new Try(false, second)) {
                t.meeting.small = true;
                if (!comesLater) t.meeting.online(second);
                long[] asked = { 0 };
                t.answer = call -> { if (asked[0] == 0) asked[0] = System.nanoTime(); return null; };
                t.start();
                check(until(() -> t.questions() == 1), "asked");
                if (comesLater) t.meeting.online(second);
                boolean up = until(t::up);
                long took = (System.nanoTime() - asked[0]) / 1_000_000;
                check(up && took < 5_000, "a silent device beside it does not hold the page (" + took + " ms, comes later " + comesLater + ")");
                check(t.tunnelled() && t.pc.fp.equals(t.connection.usedPc()), "the page has the small tunnel: " + t.said);
                check(until(() -> t.meeting.tunnels.get() == 2), "then the other device is tried: " + t.meeting.tunnels);
            }
        }
    }

    /** The answer leaves less than a dial needs: the page gets the small tunnel, and the port, open for longer, is dialed with the full time after that. */
    private static void smallTunnelLateAnswer() throws Exception {
        DirectAgain.steps = new long[] { 60_000, 60_000, 60_000, 60_000 };
        Door.answerMs = 2_500;
        try (Try t = new Try(); FakePeer port = new FakePeer(t.pc.seed)) {
            t.meeting.small = true;
            port.welcomeAfterMs = 800;
            t.answer = call -> { sleep(2_000); return opened(port.port()); };
            t.start();
            check(until(t::direct), "a late answer still links: " + t.said);
            check(until(() -> t.pageCalls.size() == 1) && t.order.equals(Arrays.asList("direct.open", "page.call")), "the page had the small tunnel before: " + t.order);
            check(port.came.get() == 1 && t.questions() == 1, "one dial, one question: " + port.came + ", " + t.asked);
            check(t.states.equals(Arrays.asList("false", "true")), "the page moved without hearing of it: " + t.states);
        } finally { DirectAgain.steps = new long[] { 150, 150, 150, 150 }; }
    }

    /** The same late answer with another device online that is silent: the port is dialed before that one is opened, whose handshake
     *  would outlast it. The other gets its turn right after, whether the port answered or was gone. */
    private static void smallTunnelLateAnswerBesideSilent() throws Exception {
        DirectAgain.steps = new long[] { 60_000, 60_000, 60_000, 60_000 };
        for (boolean there : new boolean[] { true, false }) {
            Door.answerMs = 2_500;
            FakeMeeting.Pc second = new FakeMeeting.Pc(Crypto.newSeed());
            second.silent = true;
            try (Try t = new Try(false, second); FakePeer port = new FakePeer(t.pc.seed)) {
                t.meeting.small = true;
                t.meeting.online(second);
                if (!there) port.close();
                t.answer = call -> { sleep(1_550); return opened(port.port(), 5_000); };
                t.start();
                check(until(t::up), "the page has the small tunnel");
                long up = System.nanoTime();
                if (there) {
                    check(until(t::direct), "the port is dialed while it is open, not after the silent device: " + t.said);
                    check(port.came.get() == 1 && t.questions() == 1, "one dial, one question: " + port.came + ", " + t.asked);
                }
                check(until(() -> t.meeting.tunnels.get() == 2), "then the other device is tried: " + t.meeting.tunnels);
                long took = (System.nanoTime() - up) / 1_000_000;
                check(took < 5_000, "at once, not on the connection's next look (" + took + " ms, port there " + there + ")");
                check(t.order.equals(Arrays.asList("direct.open", "page.call")), "the page had the small tunnel before, and one start: " + t.order);
            }
        }
        DirectAgain.steps = new long[] { 150, 150, 150, 150 };
    }

    /** A device of the company this phone does not pin (it joined through a PC that is off) is asked like a pinned one; over a small
     *  tunnel, when the PC is back before the answer, the tunnel closes and the page starts on the PC. */
    private static void ofTheCompany() throws Exception {
        try (Try t = new Try(true, new FakeMeeting.Pc(Crypto.newSeed())); FakePeer port = new FakePeer(t.pc.seed)) {
            t.answer = call -> opened(port.port());
            t.start();
            check(until(t::direct) && t.pc.fp.equals(t.connection.usedPc()), "the company's other phone is asked and linked: " + t.said);
            check(t.questions() == 1, "once: " + t.asked);
        }
        Door.answerMs = 60_000;
        FakeMeeting.Pc computer = new FakeMeeting.Pc(Crypto.newSeed());
        try (Try t = new Try(true, computer); FakePeer port = new FakePeer(t.pc.seed)) {
            t.meeting.small = true;
            t.answer = call -> null;
            t.start();
            check(until(() -> t.questions() == 1) && !t.up(), "asked over the small tunnel, the page waits");
            t.meeting.small = false;
            t.meeting.online(computer);
            check(until(t::up) && computer.fp.equals(t.connection.usedPc()), "the PC is back: the page starts on it: " + t.said);
            check(until(() -> t.meeting.closed.get() >= 1), "the kept tunnel closed");
            Map<String, Object> late = opened(port.port());
            late.put("id", t.asked.get(0).get("id"));
            t.pc.say.accept(late);
            Thread.sleep(700);
            check(port.dialed.get() == 0 && computer.fp.equals(t.connection.usedPc()), "and a late answer moves nothing: " + port.dialed);
        }
    }

    /** Never without a network of this phone's own, never the runtime that belongs on this phone, never for a leave (LeaveTeller). */
    private static void whoIsNeverAsked() throws Exception {
        Door.nets = NONE;
        try (Try t = new Try()) {
            t.answer = call -> Json.map("result", Json.map("addresses", new ArrayList<>()));
            t.start();
            check(until(t::up), "up");
            Thread.sleep(600);
            check(t.questions() == 0, "on mobile data alone nothing is asked");
            Door.nets = WIFI;
            check(until(() -> t.questions() > 0), "with a Wi-Fi it is");
        }
        try (Try t = new Try()) {
            OnThisPhone.stopped(t.pc.fp, "It does not run.");
            t.start();
            check(until(t::up), "up");
            Thread.sleep(600);
            check(t.questions() == 0, "the runtime that belongs on this phone is not asked: " + t.asked);
        } finally { OnThisPhone.gone(); }
        try (Try t = new Try()) {
            long end = System.currentTimeMillis() + 3_000;
            LeaveTeller.look(t.paired, MUST_MS, 600, () -> System.currentTimeMillis() < end, answer -> {}, line -> {});
            check(t.pc.channels.get() == 1 && t.questions() == 0, "a link that only looks for a leave asks nothing: " + t.pc.channels + ", " + t.asked);
        }
    }

    /** A device with addresses: tried there on the steps as before, never asked for a port – also while none of them answers. */
    private static void withAddressesAsBefore() throws Exception {
        int free;
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { free = probe.getLocalPort(); }
        try (Try t = new Try("http://127.0.0.1:" + free)) {
            t.start();
            check(until(t::up) && t.tunnelled(), "its address does not answer: the page takes the tunnel");
            Thread.sleep(800);
            check(t.tunnelled(), "and stays there");
            try (FakePeer back = new FakePeer(t.pc.seed, free)) {
                check(until(t::direct), "the address answers again: the page moves on its steps");
                check(until(() -> t.meeting.closed.get() == 1), "and the tunnel closes");
                check(back.dialed.get() == 1 && t.states.equals(Arrays.asList("false", "true")), "without a word to the page: " + t.states);
            }
            check(t.questions() == 0, "it was never asked for a port: " + t.asked);
        }
    }

    // ------------------------------------------------------------------ the pieces

    /** One phone with a page, a meeting server and a device behind it; the page makes one call each time its link comes up. */
    private static final class Try implements AutoCloseable {
        final FakeMeeting meeting = new FakeMeeting();
        final FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
        final List<String> said = Collections.synchronizedList(new ArrayList<>()), states = Collections.synchronizedList(new ArrayList<>()), order = Collections.synchronizedList(new ArrayList<>());
        final List<Map<String, Object>> asked = Collections.synchronizedList(new ArrayList<>()), pageCalls = Collections.synchronizedList(new ArrayList<>());
        final PhoneConnection.Paired paired;
        final PhoneConnection connection;
        volatile Function<Map<String, Object>, Map<String, Object>> answer = call -> Json.map("result", Json.map("addresses", new ArrayList<>()));

        Try(String... addresses) throws Exception { this(false, null, addresses); }

        /** With `ofCompany` the phone does not pin the device: the meeting server shows it with the company's certificate. `second` is pinned too, and offline. */
        Try(boolean ofCompany, FakeMeeting.Pc second, String... addresses) throws Exception {
            byte[] companySeed = Crypto.newSeed(), seed = Crypto.newSeed();
            if (ofCompany) pc.cert = cert(companySeed, 2, pc.pub);
            pc.answers = call -> {
                String method = String.valueOf(call.get("method"));
                order.add(method);
                if ("page.call".equals(method)) pageCalls.add(call);
                if (!Door.METHOD.equals(method)) return Json.map("result", Json.map("ok", true));
                asked.add(call);
                return answer.apply(call);
            };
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

        int questions() { return asked.size(); }

        boolean up() { return states.contains("true"); }

        boolean direct() { PeerChannel used = connection.used(); return used != null && used.direct(); }

        boolean tunnelled() { PeerChannel used = connection.used(); return used != null && !used.direct() && !used.isClosed(); }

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

    private static Map<String, Object> opened(int port) { return opened(port, 20_000); }

    private static Map<String, Object> opened(int port, int forMs) { return Json.map("result", Json.map("addresses", Collections.singletonList("http://127.0.0.1:" + port), "forMs", forMs)); }

    private static List<int[]> net(String ip, int prefix) { return Collections.singletonList(new int[] { DirectPipe.ipv4("http://" + ip + ":1"), prefix }); }

    private static void sleep(long ms) { try { Thread.sleep(ms); } catch (InterruptedException over) { Thread.currentThread().interrupt(); } }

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
