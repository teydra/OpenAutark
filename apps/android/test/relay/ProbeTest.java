// Owns: what a check of the phone's sockets does to them (the app comes to the front, the network changed; 25.12.2026, Probe), on a
// host JVM over real sockets (LanFirstTest's rig): a PC or a meeting server that answers after 3 s keeps its channel and its link,
// and so does one whose big frame is still on its way; a dead one is replaced, on the PC's address after about 2 s, through the
// RTC channel as soon as before on another network and within 7 s on the PC's own; calls that run survive the move; whoever answers at
// the kept address by then learns nothing.
// Never: a real phone, radio or Wi-Fi (the emulator jobs do that).
package com.teydralab.autark.android.relay;

import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

public final class ProbeTest {
    private static final long MUST_MS = 20_000;
    /** The page gives a silent line up after about this long: by then the phone is on another way. */
    private static final long PAGE_MS = 7_000;

    public static void main(String[] args) throws Exception {
        long grace = Leaving.graceMs;
        Map<String, LanFirstTest.Case> cases = new java.util.LinkedHashMap<>();
        cases.put("busyPc", ProbeTest::busyPc);
        cases.put("busyServer", ProbeTest::busyServer);
        cases.put("busyServerTakesNobodyNew", ProbeTest::busyServerTakesNobodyNew);
        cases.put("bigFrame", ProbeTest::bigFrame);
        cases.put("deadSocketToThePc", ProbeTest::deadSocketToThePc);
        cases.put("deadPcAtHome", ProbeTest::deadPcAtHome);
        cases.put("outOfTheWifi", ProbeTest::outOfTheWifi);
        cases.put("deadSocketToTheServer", ProbeTest::deadSocketToTheServer);
        cases.put("runningCalls", ProbeTest::runningCalls);
        cases.put("strangerInThePlace", ProbeTest::strangerInThePlace);
        try { LanFirstTest.run(ProbeTest.class, args, cases); } finally { Leaving.graceMs = grace; }
        System.out.println(LanFirstTest.assertions + " probe assertions passed.");
    }

    /** The PC does nothing for 3 s, not even for a new phone: nothing ends and the page hears nothing, whatever the server says. */
    private static void busyPc() throws Exception {
        for (boolean listed : new boolean[] { true, false }) {
            try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true)) {
                FakePeer peer = direct(t, meeting, listed);
                peer.busy(3_000);
                t.connection.check();
                Thread.sleep(6_500);
                check(peer.stood.get() == 1 && ended(t) == 0, "the PC answered after 3 s and keeps its channel (listed: " + listed + "): " + t.said);
                check(t.direct() && quiet(t), "the page heard nothing: " + t.states);
            }
        }
    }

    /** The meeting server does nothing for 3 s: both signalling and the independent RTC channel stay. */
    private static void busyServer() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), false)) {
            introduced(t, meeting);
            meeting.busy(3_000);
            t.connection.check();
            stays(t, meeting);
        }
    }

    /** The same, and a new connection is refused meanwhile: the old one is still the phone's link when it answers. */
    private static void busyServerTakesNobodyNew() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), false)) {
            introduced(t, meeting);
            meeting.server.close();
            meeting.busy(3_000);
            t.connection.check();
            stays(t, meeting);
        }
    }

    private static void stays(LanFirstTest.Try t, FakeMeeting meeting) throws Exception {
        Thread.sleep(6_500);
        check(meeting.registered.get() == 1 && t.pc.channels.get() == 1 && ended(t) == 0, "the server answered after 3 s and keeps the link and its RTC channel: " + t.said);
        check(t.up() && quiet(t), "the page heard nothing: " + t.states);
    }

    /** A frame takes longer than every wait here: its parts are the answer. */
    private static void bigFrame() throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_SILENT)) {
            RelayLink link = new RelayLink(Crypto.newSeed(), Collections.emptyMap(), new RelayLink.Events() {
                @Override public void presence(boolean online) {}
                @Override public void down(String reason) {}
            });
            link.connect(server.url());
            OutputStream out = server.last.getOutputStream();
            out.write(new byte[] { (byte) 0x81, 126, (byte) 0xea, 0x60 }); // a text of 60,000 bytes
            link.probe();
            try { for (int i = 0; i < 60 && link.isUp(); i++) { out.write(new byte[100]); out.flush(); Thread.sleep(100); } }
            catch (java.io.IOException gone) { /* the phone ended it: said below */ }
            check(link.isUp(), "a link that is still bringing a big frame is not silent");
            link.close();
        }
    }

    /** The socket to the PC is dead, the PC is not: a new channel to it takes the page after about 2 s, also when the phone asks again meanwhile. */
    private static void deadSocketToThePc() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true)) {
            FakePeer peer = direct(t, meeting, true);
            peer.lose();
            t.connection.check();
            Thread.sleep(700);
            t.connection.check();
            check(until(3_500, () -> peer.stood.get() == 2), "the PC is dialed anew: " + t.said);
            check(until(MUST_MS, () -> again(t)) && t.direct(), "the page starts anew on it, for the dead channel may have swallowed something: " + t.states);
            check(until(MUST_MS, () -> ended(t) == 1), "the dead one ends: " + t.said);
            Thread.sleep(500);
            check(peer.stood.get() == 2 && t.pc.channels.get() == 0 && t.direct(), "one new channel, and no RTC channel beside it: " + t.said);
        }
    }

    /** Nothing answers on the PC's address any more, in the PC's own network: the RTC channel follows before the page gives the line up. */
    private static void deadPcAtHome() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true)) {
            FakePeer peer = direct(t, meeting, true);
            peer.server.close();
            peer.lose();
            t.connection.check();
            check(until(PAGE_MS, () -> t.pc.channels.get() == 1 && again(t)), "the page is on the RTC channel: " + t.said);
        }
    }

    /** The phone left the PC's network: the RTC channel does not wait until the dead channel has ended. */
    private static void outOfTheWifi() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true)) {
            FakePeer peer = direct(t, meeting, true);
            peer.server.close();
            peer.lose();
            Door.nets = Collections::emptyList;
            t.connection.check();
            check(until(PAGE_MS, () -> t.pc.channels.get() == 1) && ended(t) == 0, "the RTC channel stands while the dead channel has its time left: " + t.said);
            check(until(MUST_MS, () -> again(t)), "and the page is on it: " + t.states);
        }
    }

    /** The socket to the meeting server is dead: the old link ends, the direct channel is independent. */
    private static void deadSocketToTheServer() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), false)) {
            introduced(t, meeting);
            meeting.lose();
            t.connection.check();
            check(until(4_500, () -> meeting.registered.get() == 2), "the phone registers anew after about 2 s: " + t.said);
            check(until(PAGE_MS, () -> lostLinks(t) != 0), "the old link ends");
            Thread.sleep(1_000);
            check(meeting.registered.get() == 2 && t.up() && quiet(t) && t.pc.channels.get() == 1, "no channel or page restart: " + t.said);
            check(lostLinks(t) == 1, "the dead link ended: " + t.said);
        }
    }

    /** The old channel is slow to answer and the PC takes a new one at once: a call the app serves for the PC ends on the old one, a call the app made hears its answer on the new one. */
    private static void runningCalls() throws Exception {
        Leaving.graceMs = 200;
        try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true)) {
            Map<String, PageLink.Reply> serving = new ConcurrentHashMap<>();
            List<String> heard = Collections.synchronizedList(new ArrayList<>());
            t.connection.pageLink().serve("test.served", (params, reply) -> serving.put("it", reply));
            FakePeer peer = direct(t, meeting, true);
            peer.say.accept(Json.map("id", 7, "method", "test.served", "params", Json.map()));
            check(until(MUST_MS, () -> serving.containsKey("it")), "the app serves the PC's call");
            t.connection.pageLink().appCall("test.made", Json.map(), new PageLink.Answer() {
                @Override public void result(Object result) { heard.add("result " + result); }
                @Override public void error(String message, String code) { heard.add("error " + code); }
            });
            check(until(MUST_MS, () -> made(peer) != null), "the PC has the app's call");
            peer.pongAfterMs = 3_000;
            t.connection.check();
            check(until(MUST_MS, () -> peer.stood.get() == 2), "a second channel stands: " + t.said);
            Thread.sleep(4_000); // past every wait of the check
            check(serving.get("it").connected() && ended(t) == 0 && heard.isEmpty(), "both calls still run: " + heard + " " + t.said);
            peer.say.accept(Json.map("id", made(peer), "result", "done"));
            check(until(MUST_MS, () -> heard.equals(Collections.singletonList("result done"))), "the app hears the PC's answer on the new channel: " + heard);
            serving.get("it").result(Json.map("done", true));
            check(until(MUST_MS, () -> peer.frames.stream().anyMatch(frame -> Json.map("id", 7.0, "result", Json.map("done", true)).equals(frame))), "the PC hears the app's on the one it asked on: " + peer.frames);
            check(until(MUST_MS, () -> ended(t) == 1) && t.direct(), "then the old channel ends: " + t.said);
        }
    }

    private static Object made(FakePeer peer) {
        return peer.frames.stream().filter(frame -> "test.made".equals(frame.get("method"))).map(frame -> frame.get("id")).findFirst().orElse(null);
    }

    /** By now somebody else's device answers at the kept address: it learns no more than on a first dial, at home and elsewhere. */
    private static void strangerInThePlace() throws Exception {
        for (boolean home : new boolean[] { true, false }) {
            try (FakeMeeting meeting = new FakeMeeting(); LanFirstTest.Try t = new LanFirstTest.Try(meeting.url(), true, true)) {
                FakePeer peer = direct(t, meeting, !home);
                peer.become(Crypto.newSeed());
                peer.lose();
                peer.hellos.clear();
                peer.frames.clear();
                if (!home) Door.nets = Collections::emptyList;
                t.connection.check();
                check(until(PAGE_MS, () -> !peer.hellos.isEmpty()), "the stranger is asked who it is: " + t.said);
                Map<String, Object> hello = peer.hellos.peek();
                LanFirstTest.plain(t, hello);
                Thread.sleep(1_500);
                check(peer.stood.get() == 1 && peer.frames.isEmpty(), "it gets no proof and no frame (at home: " + home + "): " + peer.frames);
                if (!home) check(until(PAGE_MS, () -> t.pc.channels.get() == 1), "the PC is reached on an introduced channel: " + t.said);
            }
        }
    }

    // --- the rig ---

    /** The page is up on the PC's own port. */
    private static FakePeer direct(LanFirstTest.Try t, FakeMeeting meeting, boolean listed) throws Exception {
        FakePeer peer = t.peer();
        if (listed) meeting.online(t.pc);
        t.connection.start();
        check(until(MUST_MS, () -> t.direct() && meeting.registered.get() == 1), "the page starts on a direct channel: " + t.said);
        Thread.sleep(PcLinks.SHORT_LIVED_MS + 200); // one that ends sooner is a flap and has its own pause
        return peer;
    }

    /** The page is up on an RTC channel; nothing listens at the PC's address. */
    private static void introduced(LanFirstTest.Try t, FakeMeeting meeting) throws Exception {
        meeting.online(t.pc);
        t.connection.start();
        check(until(MUST_MS, () -> t.up() && t.pc.channels.get() == 1), "the page starts on an RTC channel: " + t.said);
        Thread.sleep(PcLinks.SHORT_LIVED_MS + 200);
    }

    private static long lostLinks(LanFirstTest.Try t) {
        synchronized (t.said) { return t.said.stream().filter(line -> line.startsWith("meeting-server link ended")).count(); }
    }

    /** Channels to the PC that ended so far. */
    private static long ended(LanFirstTest.Try t) { synchronized (t.said) { return t.said.stream().filter(line -> line.matches("channel to .+ ended .+")).count(); } }

    /** The page heard one start and nothing since. */
    private static boolean quiet(LanFirstTest.Try t) { return t.states.indexOf("true") == t.states.size() - 1; }

    /** The page heard its line end and stand again. */
    private static boolean again(LanFirstTest.Try t) {
        List<String> heard = new ArrayList<>(t.states);
        int first = heard.indexOf("true"), last = heard.lastIndexOf("true");
        return last > first && last == heard.size() - 1;
    }

    private static boolean until(long ms, java.util.function.BooleanSupplier done) throws InterruptedException { return LanFirstTest.until(ms, done); }

    private static void check(boolean condition, String what) { LanFirstTest.check(condition, what); }
}
