// Owns: a company whose PC runs on this phone itself (OnThisPhone) on a host JVM – the real PhoneConnection loop against a
// loopback stand-in of the runtime's /peer/phone: it is dialed at 127.0.0.1 with the port the runtime named, with the
// meeting server away or blocked, at the new port after a restart, never without a port, and never trusted without the
// pinned key.
// Never: a real runtime (the emulator proof of phone-pc.yml), or anything beyond loopback.
package com.teydralab.autark.android.relay;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.function.BooleanSupplier;

public final class OnThisPhoneTest {
    /** For what has to happen: only a fault reaches it, a PC that is short of memory does not (23.12.2026: 5 s were too few). */
    private static final long MUST_MS = 30_000;
    /** Below the 15 s a silent meeting server is waited for: longer, and a page that did wait for it would pass. */
    private static final long BLOCKED_MS = 10_000;
    /** From the port of the runtime on this phone to the page, whatever the meeting server does. */
    private static final long PAGE_MS = 3_000;
    private static int assertions;

    public static void main(String[] args) throws Exception {
        theHolder();
        twoHostedCompanies();
        meetingServerAway();
        meetingServerBlocked();
        comesUpWhileBlocked();
        anotherKeyOnThePort();
        besideAPc();
        whenToAsk();
        joinsWhileLinked();
        System.out.println("OnThisPhoneTest: " + assertions + " assertions passed.");
    }

    private static void twoHostedCompanies() {
        List<String> none = Collections.emptyList();
        OnThisPhone.at("first", 40300);
        OnThisPhone.at("second", 40301);
        check(OnThisPhone.addresses("first", none).equals(List.of("http://127.0.0.1:40300")), "opening the second leaves the first port");
        OnThisPhone.stopped("second", "Stopped");
        check(OnThisPhone.waiting(List.of("second")).equals("Stopped") && OnThisPhone.up("first"), "only the second stopped");
        OnThisPhone.at("second", 40302);
        OnThisPhone.gone("first");
        check(!OnThisPhone.belongs("first") && OnThisPhone.addresses("second", none).equals(List.of("http://127.0.0.1:40302")),
            "the first was deleted; the second keeps its new port");
        OnThisPhone.gone("second");
    }

    private static void theHolder() {
        List<String> kept = Arrays.asList("http://192.168.1.20:47812");
        int[] woken = { 0 };
        Runnable wake = () -> woken[0]++;
        OnThisPhone.listen(wake);
        check(!OnThisPhone.up("aa") && OnThisPhone.addresses("aa", kept) == kept, "nothing runs here: the kept addresses stay");
        OnThisPhone.at("aa", 0);
        check(!OnThisPhone.up("aa") && OnThisPhone.addresses("aa", kept) == kept && OnThisPhone.waiting(Arrays.asList("bb", "aa")).contains("starting"), "without a port it is starting and not dialed");
        check(OnThisPhone.waiting(Arrays.asList("bb")) == null, "a company without this phone's PC hears nothing of it");
        OnThisPhone.at("aa", 40123);
        check(OnThisPhone.up("aa") && OnThisPhone.waiting(Arrays.asList("aa")) == null, "with a port it is up");
        check(OnThisPhone.addresses("aa", kept).equals(Arrays.asList("http://127.0.0.1:40123", "http://192.168.1.20:47812")), "its own port is dialed first");
        check(!OnThisPhone.up("bb") && OnThisPhone.addresses("bb", kept) == kept, "another PC of the company is not here");
        int before = woken[0];
        OnThisPhone.at("aa", 40123);
        check(woken[0] == before, "the same news wakes nobody");
        OnThisPhone.at("aa", 70000);
        check(!OnThisPhone.up("aa"), "a port that is none is not dialed");
        OnThisPhone.stopped("aa", "No space.");
        check(!OnThisPhone.up("aa") && OnThisPhone.waiting(Arrays.asList("aa")).equals("No space."), "stopped, it says why");
        OnThisPhone.gone();
        check(woken[0] == before + 3 && OnThisPhone.waiting(Arrays.asList("aa")) == null, "each change wakes the connections");
        OnThisPhone.quiet(wake);
        OnThisPhone.at("aa", 1);
        OnThisPhone.gone();
        check(woken[0] == before + 3, "a stopped connection hears nothing more");
    }

    /** No meeting server at all (flight mode): starting, up at its port, gone, up again at another port. */
    private static void meetingServerAway() throws Exception {
        byte[] seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String fp = Crypto.fingerprint(pub);
        int nobody;
        try (ServerSocket free = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) { nobody = free.getLocalPort(); }
        List<String> said = Collections.synchronizedList(new ArrayList<>());
        PhoneConnection connection = connection("ws://127.0.0.1:" + nobody + "/relay", fp, pub, said);
        OnThisPhone.at(fp, 0);
        connection.start();
        try {
            check(until(MUST_MS, () -> said.contains("false Autark is starting on this phone…")), "while it has no port the phone says that it starts: " + said);
            check(connection.used() == null, "nothing is dialed without a port");
            FakePeer first = new FakePeer(seed);
            OnThisPhone.at(fp, first.port());
            check(until(MUST_MS, () -> connection.used() != null), "the runtime's port is dialed without a meeting server: " + said);
            check(connection.used().direct() && fp.equals(connection.usedPc()), "the page rides a direct channel to it");
            check(until(MUST_MS, () -> said.contains("true Connected to This phone directly.")), "the page hears it: " + said);
            int then = said.size();
            Thread.sleep(2_500); // the loop goes on trying the meeting server meanwhile
            check(said.size() == then, "the tries towards the meeting server do not take the page's connection away: " + said);

            OnThisPhone.at(fp, 0); // the runtime ended and starts again
            first.close();
            check(until(MUST_MS, () -> connection.used() == null), "its channel ended with it");
            OnThisPhone.stopped(fp, "Not enough space on this phone.");
            check(until(MUST_MS, () -> said.contains("false Not enough space on this phone.")), "when it stopped for good the person reads why: " + said);
            FakePeer second = new FakePeer(seed);
            OnThisPhone.at(fp, second.port());
            check(until(MUST_MS, () -> connection.used() != null), "after a restart it is dialed at its new port: " + said);
            second.close();
        } finally { connection.stop(); OnThisPhone.gone(); }
    }

    /** The meeting server takes the connection and never answers: nothing waits for it. */
    private static void meetingServerBlocked() throws Exception {
        byte[] seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String fp = Crypto.fingerprint(pub);
        try (ServerSocket silent = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")); FakePeer runtime = new FakePeer(seed)) {
            OnThisPhone.at(fp, runtime.port());
            PhoneConnection connection = connection("ws://127.0.0.1:" + silent.getLocalPort() + "/relay", fp, pub, new ArrayList<>());
            connection.start();
            try {
                check(until(BLOCKED_MS, () -> connection.used() != null), "the page is up while the meeting server still has not answered");
            } finally { connection.stop(); OnThisPhone.gone(); }
        }
    }

    /** The same, and the runtime still starts when the phone begins to wait for that server: the page is up as soon as the runtime is. */
    private static void comesUpWhileBlocked() throws Exception {
        byte[] seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String fp = Crypto.fingerprint(pub);
        List<String> said = Collections.synchronizedList(new ArrayList<>());
        try (ServerSocket silent = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")); FakePeer runtime = new FakePeer(seed)) {
            OnThisPhone.at(fp, 0);
            PhoneConnection connection = connection("ws://127.0.0.1:" + silent.getLocalPort() + "/relay", fp, pub, said);
            connection.start();
            try {
                check(until(MUST_MS, () -> said.contains("false Reaching the meeting server…")), "the phone waits for the meeting server: " + said);
                silent.setSoTimeout((int) MUST_MS);
                try (java.net.Socket held = silent.accept()) {
                    check(runtime.came.get() == 0, "nothing is dialed while it has no port");
                    long start = System.nanoTime();
                    OnThisPhone.at(fp, runtime.port());
                    boolean came = until(1_000, () -> runtime.came.get() > 0);
                    long elapsed = System.nanoTime() - start;
                    check(came && elapsed < 1_000_000_000L, "the loopback dial must start in under a second while the server is silent");
                    System.out.println("OnThisPhoneTest: loopback request within " + elapsed / 1_000_000 + " ms of the port coming up.");
                    boolean stands = until(PAGE_MS - elapsed / 1_000_000, () -> connection.used() != null && runtime.stood.get() == 1);
                    check(stands, "the page is up within " + PAGE_MS + " ms of the port, without the meeting server: " + said);
                    System.out.println("OnThisPhoneTest: page up within " + (System.nanoTime() - start) / 1_000_000 + " ms of the port coming up.");
                    check(connection.used().direct() && fp.equals(connection.usedPc()) && runtime.stood.get() == 1, "on one direct channel to it");
                }
            } finally { connection.stop(); OnThisPhone.gone(); }
        }
    }

    /** Another app answers on that port: the handshake refuses it like any address with a wrong key. */
    private static void anotherKeyOnThePort() throws Exception {
        byte[] pub = Crypto.ed25519Public(Crypto.newSeed()), stranger = Crypto.newSeed();
        String fp = Crypto.fingerprint(pub);
        try (FakeWs relay = new FakeWs(FakeWs.Mode.REFUSE); FakePeer other = new FakePeer(stranger)) {
            OnThisPhone.at(fp, other.port());
            List<String> said = Collections.synchronizedList(new ArrayList<>());
            PhoneConnection connection = connection(relay.url(), fp, pub, said);
            connection.start();
            try {
                check(until(MUST_MS, () -> other.dialed.get() > 0), "the port was dialed");
                Thread.sleep(1_500);
                check(connection.used() == null && new ArrayList<>(said).stream().noneMatch(line -> line.startsWith("true")), "a wrong key on the port carries nothing: " + said);
            } finally { connection.stop(); OnThisPhone.gone(); }
        }
    }

    /** The company lives on a PC and this phone runs one more: the page stays on the PC, what works on the phone's screen goes in here. */
    private static void besideAPc() throws Exception {
        byte[] pcSeed = Crypto.newSeed(), pcPub = Crypto.ed25519Public(pcSeed), seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String pcFp = Crypto.fingerprint(pcPub), fp = Crypto.fingerprint(pub);
        try (FakeWs relay = new FakeWs(FakeWs.Mode.REFUSE); FakePeer pc = new FakePeer(pcSeed); FakePeer inside = new FakePeer(seed); FakePeer other = new FakePeer(Crypto.newSeed())) {
            List<PhoneConnection.Pc> pcs = Arrays.asList(
                new PhoneConnection.Pc(pcFp, Crypto.b64url(pcPub), "The PC", "dev_pc", List.of("http://127.0.0.1:" + pc.port())),
                new PhoneConnection.Pc(fp, Crypto.b64url(pub), "This phone", "dev_here", Collections.<String>emptyList()));
            PhoneConnection connection = new PhoneConnection(new PhoneConnection.Paired(relay.url(), Crypto.b64url(Crypto.newSeed()), "dev_phone", pcs), (text, connected) -> {});
            PageLink link = connection.pageLink();
            List<String> pageHears = Collections.synchronizedList(new ArrayList<>()), hereHears = Collections.synchronizedList(new ArrayList<>());
            link.onLive((event, data) -> pageHears.add(event));
            link.onHereLive((event, data) -> hereHears.add(event));
            connection.start();
            try {
                check(until(MUST_MS, () -> pcFp.equals(connection.usedPc())), "the page is on the PC");
                check(link.herePeer() == null, "nothing runs in here yet");
                OnThisPhone.beside(fp, other.port());
                check(until(MUST_MS, () -> other.dialed.get() > 0), "its port is dialed");
                Thread.sleep(500);
                check(link.herePeer() == null, "another app on that port carries nothing: the key decides");
                OnThisPhone.beside(fp, inside.port());
                check(until(MUST_MS, () -> link.herePeer() != null), "a way of its own to the runtime inside this phone");
                check(((PeerChannel) link.herePeer()).direct() && pcFp.equals(connection.usedPc()) && !link.pageIsHere(), "a direct one, and the page stays on the PC");
                int before = pc.frames.size();
                link.hereCall("moonwalk.start", Json.map("phone", true), null);
                java.util.Map<String, Object> came = null;
                for (int n = 0; n < 20 && (came == null || !"moonwalk.start".equals(came.get("method"))); n++) came = inside.frames.poll(5, java.util.concurrent.TimeUnit.SECONDS);
                check(came != null && pc.frames.size() == before, "a job for this phone goes to it and nothing of it to the PC");
                inside.say.accept(Json.map("event", "moonwalk.state", "data", Json.map("jobs", new ArrayList<>())));
                check(until(MUST_MS, () -> hereHears.contains("moonwalk.state")) && !pageHears.contains("moonwalk.state"), "its live words are the bubble's, not the page's");
                OnThisPhone.notBeside(fp);
                inside.close();
                check(until(MUST_MS, () -> link.herePeer() == null) && pcFp.equals(connection.usedPc()), "switched off, the PC is what is left");
            } finally { connection.stop(); OnThisPhone.gone(fp); }
        }
    }

    /** A few questions for each start of the runtime, then rest: it may be another company's. */
    private static void whenToAsk() {
        Unlisted asking = new Unlisted();
        java.util.Map<String, Integer> none = Collections.emptyMap(), first = Collections.singletonMap("aa", 40300);
        check(!asking.due(none, 0) && asking.waitMs(0) == Long.MAX_VALUE, "nothing is missing: no question");
        int asked = 0;
        long now = 1_000, last = 0;
        for (; now < 600_000; now += 500) if (asking.due(first, now)) { asked++; last = now; }
        check(asked == Unlisted.PAUSES_MS.length && last < 90_000, "asked " + asked + " times, the last at " + last);
        check(asking.waitMs(now) == Long.MAX_VALUE, "then the connection rests as before");
        check(asking.due(Collections.singletonMap("aa", 40301), now) && asking.waitMs(now) == 3_000, "a new start of the runtime is asked for again");
        check(!asking.due(none, now) && asking.waitMs(now) == Long.MAX_VALUE, "listed or gone: no question is left");
    }

    /** "Run agents on this phone" while the phone is linked: the PC names the new one only when asked, and not at once. */
    private static void joinsWhileLinked() throws Exception {
        byte[] pcSeed = Crypto.newSeed(), pcPub = Crypto.ed25519Public(pcSeed), seed = Crypto.newSeed(), pub = Crypto.ed25519Public(seed);
        String pcFp = Crypto.fingerprint(pcPub), fp = Crypto.fingerprint(pub);
        try (FakeWs relay = new FakeWs(FakeWs.Mode.REFUSE); FakePeer pc = new FakePeer(pcSeed); FakePeer inside = new FakePeer(seed)) {
            PhoneConnection.Pc thePc = new PhoneConnection.Pc(pcFp, Crypto.b64url(pcPub), "The PC", "dev_pc", List.of("http://127.0.0.1:" + pc.port()));
            PhoneConnection.Pc thePhone = new PhoneConnection.Pc(fp, Crypto.b64url(pub), "This phone", "dev_here", Collections.<String>emptyList());
            PhoneConnection connection = new PhoneConnection(new PhoneConnection.Paired(relay.url(), Crypto.b64url(Crypto.newSeed()), "dev_phone", Collections.singletonList(thePc)), (text, connected) -> {});
            java.util.concurrent.atomic.AtomicInteger asked = new java.util.concurrent.atomic.AtomicInteger();
            connection.onUnlisted(() -> {
                boolean knows = asked.incrementAndGet() > 1;
                new Thread(() -> connection.updatePcs(knows ? Arrays.asList(thePc, thePhone) : Collections.singletonList(thePc))).start();
            });
            PageLink link = connection.pageLink();
            connection.start();
            try {
                check(until(MUST_MS, () -> pcFp.equals(connection.usedPc())), "the page is on the PC");
                Thread.sleep(500);
                check(asked.get() == 0, "nothing runs in here: the list is not asked for");
                OnThisPhone.beside(fp, inside.port());
                check(until(MUST_MS, () -> asked.get() > 0) && inside.dialed.get() == 0, "it is not listed: the list is asked for, and nobody dials an unknown key");
                check(until(MUST_MS, () -> link.herePeer() != null), "once the company names it, it has a way of its own");
                check(asked.get() == 2 && ((PeerChannel) link.herePeer()).direct(), "a direct one, after the second question: " + asked.get());
                check(until(MUST_MS, () -> pcFp.equals(connection.usedPc())) && !link.pageIsHere(), "the page stays on the PC");
            } finally { connection.stop(); OnThisPhone.gone(fp); }
        }
    }

    private static PhoneConnection connection(String relay, String fp, byte[] pub, List<String> said) {
        List<PhoneConnection.Pc> pcs = Collections.singletonList(new PhoneConnection.Pc(fp, Crypto.b64url(pub), "This phone", "dev_here", Collections.<String>emptyList()));
        return new PhoneConnection(new PhoneConnection.Paired(relay, Crypto.b64url(Crypto.newSeed()), "dev_phone", pcs), (text, connected) -> said.add(connected + " " + text));
    }

    private static boolean until(long ms, BooleanSupplier done) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (!done.getAsBoolean()) {
            if (System.currentTimeMillis() > end) return false;
            Thread.sleep(20);
        }
        return true;
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
