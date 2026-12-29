// The phone's real connection to its PCs over the public relays (29.12.2026): a whole PhoneConnection, small relays in this process and
// a played PC behind a data channel (FakeRtc), beside today's meeting server or without one. Here: who comes first, what an older PC
// notices (nothing), when the server helps out, and what a lost link, a new network, a new address and a signed removal do.
// Not here: the exchange itself (find/FindTest), a real data channel, a real phone's sleep.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.PlayedPc;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

public final class FoundTest {
    private static final int SPEED = 5;
    private static int assertions;

    /** One phone with one PC, and the server where the scene has one. */
    private static final class Rig implements AutoCloseable {
        final PlayedPc.World world;
        final FakeMeeting meeting;
        final byte[] phoneSeed = Crypto.newSeed(), pcSeed = Crypto.newSeed();
        final FakeMeeting.Pc pc = new FakeMeeting.Pc(pcSeed);
        final List<String> log = new CopyOnWriteArrayList<>();
        final AtomicInteger removed = new AtomicInteger();
        PlayedPc onRelays;
        PhoneConnection connection;

        Rig() throws Exception { world = new PlayedPc.World(SPEED); meeting = new FakeMeeting(); Finding.use(world::finding); }

        void onRelays() { onRelays = new PlayedPc(world, pcSeed, Crypto.ed25519Public(phoneSeed), offer -> meeting.takes(pc, offer)); }

        void start(String server) throws Exception {
            connection = new PhoneConnection(new PhoneConnection.Paired(server, Crypto.b64url(phoneSeed), "dev_phone", Collections.singletonList(pc.pinned())), new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) {}
                @Override public void log(String line) { log.add(line); }
            });
            connection.onRemoved(removed::incrementAndGet);
            connection.start(0, "gate", new UiFiles(path -> null));
        }

        boolean up() {
            PeerChannel used = connection.used();
            return used != null && !used.isClosed();
        }

        @Override public void close() throws Exception {
            if (connection != null) connection.stop();
            if (onRelays != null) onRelays.close();
            Finding.use(null);
            meeting.close();
            world.close();
        }
    }

    private interface Scene { void play(Rig rig) throws Exception; }

    public static void main(String[] args) throws Exception {
        play("no server", FoundTest::noServer);
        play("both ways", FoundTest::bothWays);
        play("older PC", FoundTest::olderPc);
        play("server helps", FoundTest::serverHelps);
        play("lost link", FoundTest::lostLink);
        play("new address", FoundTest::newAddress);
        play("removed", FoundTest::removed);
        System.out.println("Found over the relays: " + assertions + " assertions");
        System.exit(0);
    }

    private static void play(String name, Scene scene) throws Exception {
        try (Rig rig = new Rig()) { scene.play(rig); }
        catch (AssertionError wrong) { throw new AssertionError(name + ": " + wrong.getMessage(), wrong); }
    }

    /** The meeting server is gone: also the first meeting of the two on the relays makes the link. */
    private static void noServer(Rig rig) throws Exception {
        rig.onRelays();
        rig.start("ws://127.0.0.1:1/relay");
        within(20_000, rig::up, "the phone reaches its PC without our server");
        check(rig.connection.used().direct() && rig.meeting.introductions.get() == 0, "directly");
        check(rig.world.remembers.size() == 1, "and remembers that the two know the relays");
        Thread.sleep(3_000);
        check(rig.pc.channels.get() == 1 && rig.up(), "one link, and it stays: " + rig.pc.channels.get());
    }

    /** A pair that knows the relays uses them, although the server is there. */
    private static void bothWays(Rig rig) throws Exception {
        rig.world.knowsAll = true;
        rig.meeting.online(rig.pc);
        rig.onRelays();
        rig.start(rig.meeting.url());
        within(20_000, rig::up, "they meet");
        check(rig.meeting.introductions.get() == 0 && rig.log.stream().noneMatch(line -> line.startsWith("server-used")), "over the relays, not the server: " + rig.log);
    }

    /** A PC that was never heard on the relays: today's way, and at once. */
    private static void olderPc(Rig rig) throws Exception {
        rig.meeting.online(rig.pc);
        long since = System.currentTimeMillis();
        rig.start(rig.meeting.url());
        within(10_000, rig::up, "an older PC is reached through the server");
        check(System.currentTimeMillis() - since < 20_000 / SPEED && rig.meeting.introductions.get() == 1, "without waiting for relays: " + (System.currentTimeMillis() - since) + " ms");
        check(rig.log.stream().noneMatch(line -> line.startsWith("server-used")), "which is no news");
        check(rig.world.remembers.isEmpty(), "and says nothing about the relays");
    }

    /** Known on the relays, and nothing comes there: 20 s, then the server, and the reason is kept. */
    private static void serverHelps(Rig rig) throws Exception {
        rig.world.knowsAll = true;
        rig.meeting.online(rig.pc);
        long since = System.currentTimeMillis();
        rig.start(rig.meeting.url());
        within(20_000, rig::up, "the server helps out");
        long took = System.currentTimeMillis() - since;
        check(took >= 20_000 / SPEED - 300, "after the relays had their time: " + took + " ms");
        within(1_000, () -> rig.log.contains("server-used, nothing heard on the relays"), "with the reason in the log: " + rig.log);
    }

    /** The link breaks, on the same network and on another one: found again, without the server. */
    private static void lostLink(Rig rig) throws Exception {
        rig.onRelays();
        rig.start("ws://127.0.0.1:1/relay");
        within(20_000, rig::up, "they meet");
        rig.meeting.cut(rig.pc);
        within(20_000, () -> rig.pc.channels.get() == 2 && rig.up(), "a link that broke comes back");
        Finding.moved();
        rig.meeting.cut(rig.pc);
        within(20_000, () -> rig.pc.channels.get() == 3 && rig.up(), "also on another network");
        rig.onRelays.close(); // the PC restarts: another run
        rig.meeting.cut(rig.pc);
        Thread.sleep(2_000);
        check(!rig.up(), "it is away");
        rig.onRelays();
        within(70_000, () -> rig.pc.channels.get() == 4 && rig.up(), "and when the PC is back, the phone finds it by itself");
    }

    /** The PC has a new address, which only its hello says: it is dialed. */
    private static void newAddress(Rig rig) throws Exception {
        InetAddress own = null;
        for (NetworkInterface each : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (each.isUp() && !each.isLoopback()) for (InetAddress at : Collections.list(each.getInetAddresses())) if (at instanceof Inet4Address && !at.isLinkLocalAddress()) own = at;
        }
        if (own == null) { System.out.println("No network here: the new address was not dialed."); return; }
        try (ServerSocket port = new ServerSocket()) {
            port.bind(new InetSocketAddress(own, 0));
            AtomicInteger dialed = new AtomicInteger();
            Thread takes = new Thread(() -> { try { for (;;) { port.accept(); dialed.incrementAndGet(); } } catch (java.io.IOException over) { /* closed */ } });
            takes.setDaemon(true);
            takes.start();
            rig.onRelays = new PlayedPc(rig.world, rig.pcSeed, Crypto.ed25519Public(rig.phoneSeed), offer -> "v=0"); // no data channel comes about
            rig.onRelays.address(own.getHostAddress() + ":" + port.getLocalPort());
            rig.start("ws://127.0.0.1:1/relay");
            within(20_000, () -> dialed.get() > 0, "the address from the hello is dialed");
        }
    }

    /** A removal said over the relays counts only with the signature of who removed, and only for this phone. */
    private static void removed(Rig rig) throws Exception {
        rig.onRelays();
        rig.start("ws://127.0.0.1:1/relay");
        within(20_000, rig::up, "they meet");
        String phone = Crypto.b64url(Crypto.ed25519Public(rig.phoneSeed));
        rig.onRelays.say(gone(phone, rig, Crypto.newSeed()));
        rig.onRelays.say(gone(Crypto.b64url(Crypto.ed25519Public(Crypto.newSeed())), rig, rig.pcSeed));
        Thread.sleep(2_500);
        check(rig.removed.get() == 0, "a wrong signature, or another device's removal, does nothing");
        rig.onRelays.say(gone(phone, rig, rig.pcSeed));
        within(10_000, () -> rig.removed.get() > 0, "a signed one for this phone is heard");
        within(5_000, () -> rig.onRelays.got().contains("got"), "and confirmed");
    }

    private static Map<String, Object> gone(String key, Rig rig, byte[] signer) {
        long at = 1_800_000_000_000L;
        String by = rig.pc.pub;
        String sig = Crypto.b64url(Crypto.sign(signer, Crypto.utf8("wf-removed-v1|" + key + "|" + at + "|" + by)));
        return Json.map("w", "gone", "entry", Json.map("key", key, "at", at, "by", by, "sig", sig));
    }

    private static void within(long ms, BooleanSupplier yes, String what) throws InterruptedException {
        for (long until = System.currentTimeMillis() + ms; !yes.getAsBoolean() && System.currentTimeMillis() < until; ) Thread.sleep(20);
        check(yes.getAsBoolean(), what);
    }

    private static void check(boolean yes, String what) {
        assertions++;
        if (!yes) throw new AssertionError(what);
    }
}
