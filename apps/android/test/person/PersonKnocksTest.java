package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.DirectPipe;
import com.teydralab.autark.android.relay.PeerChannel;
import java.io.IOException;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;
import static com.teydralab.autark.android.person.PersonLineTest.entries;
import static com.teydralab.autark.android.person.PersonLineTest.pub;
import static com.teydralab.autark.android.person.PersonLineTest.seed;
import static com.teydralab.autark.android.person.PersonLineTest.text;
import static com.teydralab.autark.android.person.PersonNearTest.ENDS;
import static com.teydralab.autark.android.person.PersonNearTest.on;
import static com.teydralab.autark.android.person.PersonNearTest.rest;
import static com.teydralab.autark.android.person.PersonNearTest.until;

/** Each address has its own account of knocks (Knocks): what one of them does costs the device beside it nothing. */
public final class PersonKnocksTest {
    private static final long BEGIN = 1_800_000_000_000L;

    public static void main(String[] args) throws Exception {
        PersonLineTest.read();
        List<Map<String, Object>> own = new ArrayList<>();
        Map<String, PersonLineTest.Case> tests = new LinkedHashMap<>();
        tests.put("one address: twenty at once, then one every 50 ms", one -> each());
        tests.put("another address has its own twenty, and a knock that is refused costs nobody anything", one -> beside());
        tests.put("the whole network: a hundred at once, then one every 10 ms", one -> together());
        tests.put("the meeting server has its own twenty, and takes none from the network", one -> meeting());
        tests.put("when all 256 addresses still count, a new one draws only from the shared account", one -> full());
        tests.put("two thousand addresses one after the other: each is heard, and few are kept in mind", one -> forgets());
        tests.put("one address knocks without end, and a device at another one has its line at once", one -> flood());
        for (String name : tests.keySet()) own.add(new LinkedHashMap<>(Collections.singletonMap("name", name)));
        PersonLineTest.all("knocks", own, one -> {
            try { tests.get(text(one, "name")).run(one); }
            finally { for (Runnable end : ENDS) end.run(); ENDS.clear(); }
        });
        PersonLineTest.ended("person knocks");
    }

    private static final class Street {
        long now = BEGIN;
        final Knocks knocks = new Knocks(() -> now);
        /** How many of so many knocks at one moment are heard. */
        int heard(String from, int times) {
            int heard = 0;
            for (int i = 0; i < times; i++) if (knocks.take(from)) heard++;
            return heard;
        }
    }

    private static void each() {
        Street street = new Street();
        equal(20, street.heard("a", 50), "at once");
        street.now += 49;
        equal(0, street.heard("a", 5), "after 49 ms");
        street.now += 1;
        equal(1, street.heard("a", 5), "after 50 ms");
        street.now += 500;
        equal(10, street.heard("a", 50), "after half a second more");
        street.now += 60_000;
        equal(20, street.heard("a", 50), "after a minute, and not more than at the start");
    }

    private static void beside() {
        Street street = new Street();
        equal(20, street.heard("a", 5_000), "the first address");
        equal(20, street.heard("b", 50), "the second one");
        street.now += 50;
        equal(1, street.heard("a", 1), "it is heard again after 50 ms, however often it was refused");
    }

    private static void together() {
        Street street = new Street();
        int heard = 0;
        for (int i = 0; i < 30; i++) heard += street.heard("address " + i, 10);
        equal(100, heard, "at once");
        street.now += 9;
        equal(0, street.heard("another", 5), "after 9 ms");
        street.now += 1;
        equal(1, street.heard("another", 5), "after 10 ms");
    }

    private static void meeting() {
        Street street = new Street();
        for (int i = 0; i < 5; i++) equal(20, street.heard("address " + i, 20), "address " + i);
        equal(0, street.heard("another", 1), "the network has none left");
        equal(20, street.heard(Knocks.MEETING, 50), "through the meeting server");
        street.now += 50;
        equal(1, street.heard(Knocks.MEETING, 5), "and one after 50 ms");
        Street quiet = new Street();
        quiet.heard(Knocks.MEETING, 50);
        int heard = 0;
        for (int i = 0; i < 10; i++) heard += quiet.heard("address " + i, 10);
        equal(100, heard, "the network has all of its own");
    }

    /** Moving the clock back and forward can refill the shared account before the individual ones. */
    private static void full() {
        Street street = new Street();
        for (int i = 0; i < 256; i++) {
            if (i == 100 || i == 200) {
                street.now -= 1_000;
                equal(0, street.heard("another", 1), "the clock went back");
                street.now += 1_000;
            }
            check(street.knocks.take("address " + i), "address " + i);
        }
        equal(19, street.heard("address 0", 25), "the first address keeps its account");
        equal(25, street.heard("another", 50), "only the shared account counts now");
        equal(256, street.knocks.kept(), "no more places");
        street.now += 1_000;
        equal(20, street.heard("another", 25), "there is room again");
        equal(1, street.knocks.kept(), "only the new address stays");
    }

    private static void forgets() {
        Street street = new Street();
        int most = 0;
        for (int i = 0; i < 2_000; i++) {
            check(street.knocks.take("address " + i), "address " + i);
            most = Math.max(most, street.knocks.kept());
            street.now += 10;
        }
        check(most <= Knocks.ADDRESSES, "kept in mind: " + most);
        equal(19, street.heard("address 1999", 50), "the last one still counts");
    }

    /** Four threads open one line after the other from one address and say nothing on them. */
    private static void flood() throws Exception {
        PersonNearTest.Home office = new PersonNearTest.Home("A", entries(Arrays.asList(0.0, 1.0)), new PersonNearTest.Here("127.0.0.2", PersonNearTest.free()));
        until(() -> on(office.loop, office.near::port) > 0, "it listens");
        int port = on(office.loop, office.near::port);
        AtomicInteger knocks = new AtomicInteger();
        List<Thread> all = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            Thread thread = new Thread(() -> {
                while (!Thread.currentThread().isInterrupted()) try (Socket line = knock(port)) { knocks.incrementAndGet(); } catch (IOException no) { /* the next one */ }
            });
            thread.setDaemon(true);
            all.add(thread);
            thread.start();
        }
        try {
            until(() -> knocks.get() >= 200, "it knocks and knocks");
            for (int i = 0; i < 8; i++) {
                int before = knocks.get();
                CountDownLatch done = new CountDownLatch(1);
                AtomicReference<PeerChannel> channel = new AtomicReference<>();
                DirectPipe pipe = DirectPipe.dial("ws://127.0.0.2:" + port + "/", 3_000, 3_000);
                PeerChannel.dial(pipe, DeviceKey.of(seed("B")), "my-id", Crypto.fromB64url(pub("A")), new PeerChannel.Done() {
                    @Override public void open(PeerChannel open) { channel.set(open); done.countDown(); }
                    @Override public void failed() { done.countDown(); }
                });
                check(done.await(3, TimeUnit.SECONDS) && channel.get() != null, "line " + (i + 1) + " of the device beside it");
                until(() -> knocks.get() > before, "and it still knocks");
                rest(100);
            }
        } finally {
            for (Thread one : all) one.interrupt();
            for (Thread one : all) one.join(5_000);
        }
    }

    private static Socket knock(int port) throws IOException {
        Socket socket = new Socket();
        try {
            socket.bind(new java.net.InetSocketAddress("127.0.0.66", 0));
            socket.connect(new java.net.InetSocketAddress("127.0.0.2", port), 3_000);
            socket.setSoTimeout(1_000);
            socket.getOutputStream().write((PersonNearTest.ASKS + "\r\n").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            socket.getInputStream().read();
        } catch (IOException no) { socket.close(); throw no; }
        return socket;
    }
}
