// Test helper: one device with My ID on, as the app starts it: its own thread, its own connection, its own network on this PC's loopback –
// never on its real network.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.io.IOException;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BiConsumer;

final class Device implements MyIdService.Host {
    static final String NAME = "Pocket";

    final Phone phone;
    final Parts parts;
    final Running running;
    private final CountDownLatch over = new CountDownLatch(1);

    /** `own` is its address, and `everybody` hears its questions. */
    Device(Phone phone, String url, String own, int port, String... everybody) { this(phone, url, Joining.Doors.of(() -> null), own, port, everybody); }
    /** `doors`: the way without the server as well. */
    Device(Phone phone, String url, Joining.Doors doors, String own, int port, String... everybody) {
        this.phone = phone;
        parts = Parts.open(true, () -> phone.disk, () -> phone.seal, System::currentTimeMillis, Crypto::random);
        running = new Running(true, () -> {
            Loop loop = new Loop();
            return new Running.Made(loop, () -> new MyIdService(parts, System::currentTimeMillis, loop, Crypto::random, Math::random, this,
                Meeting.over(url, loop, loop.io()), () -> new LanNet(loop, loop.io(), new Loopback(own, port, everybody), () -> {}, () -> {}), doors), () -> { loop.stop(); over.countDown(); });
        });
        running.hold("page");
    }

    /** Runs on My ID's thread each time this phone says what it is called; a test can stop it there. */
    volatile Runnable named = () -> {};
    @Override public Notes.Card card() { named.run(); return new Notes.Card(NAME, Notes.Card.PHONE); }
    @Override public int companies() { return 3; }
    @Override public void changed() {}
    /** The companies another device gave to this phone, by their keys. */
    final Map<String, PhoneConnection.Paired> given = new java.util.concurrent.ConcurrentHashMap<>();
    @Override public Collection<String> held() { return given.keySet(); }
    @Override public void store(Object grant, String company, byte[] seed, String ref, java.util.function.Consumer<String> stored) {
        PhoneConnection.Paired paired = com.teydralab.autark.android.relay.Offers.paired(grant, company, seed);
        if (paired == null || !paired.deviceId.equals(ref)) { stored.accept(null); return; }
        given.put(company, paired);
        stored.accept("c" + given.size());
    }

    /** What the service answers to `what`, as the page would get it; a refusal comes as it is. */
    Map<String, Object> asks(BiConsumer<MyIdService, MyIdService.Answer> what) throws InterruptedException {
        CountDownLatch done = new CountDownLatch(1);
        List<Map<String, Object>> answers = new ArrayList<>();
        PersonError[] no = {null};
        running.with(service -> what.accept(service, new MyIdService.Answer() {
            @Override public void is(Map<String, Object> answer) { answers.add(answer); done.countDown(); }
            @Override public void no(PersonError why) { no[0] = why; done.countDown(); }
        }));
        People.check(done.await(20, TimeUnit.SECONDS), "My ID answers");
        if (no[0] != null) throw no[0];
        return answers.get(0);
    }

    Map<String, Object> get() throws InterruptedException { return asks(MyIdService::get); }

    /** How many other devices it has a line to; -1: it does not know its list. */
    int lines() {
        Map<String, Object> answer;
        try { answer = get(); } catch (PersonError no) { return -1; } catch (InterruptedException end) { throw new AssertionError(end); }
        if (!"in".equals(answer.get("is"))) return -1;
        int lines = 0;
        for (Object row : (List<?>) answer.get("devices")) if (!phone.me().equals(((Map<?, ?>) row).get("key")) && Boolean.TRUE.equals(((Map<?, ?>) row).get("online"))) lines++;
        return lines;
    }

    void end() throws InterruptedException { running.let("page"); People.check(over.await(20, TimeUnit.SECONDS), "My ID ends"); }

    private static final class Loopback implements LanNet.Where {
        private final InetAddress own;
        private final int port;
        private final List<InetAddress> everybody = new ArrayList<>();
        Loopback(String own, int port, String... everybody) { this.own = at(own); this.port = port; for (String one : everybody) this.everybody.add(at(one)); }
        @Override public InetAddress own() { return own; }
        @Override public int port() { return port; }
        @Override public Collection<InetAddress> everybody() { return everybody; }
        /** Where a scanned code says it is found. */
        @Override public List<String> addresses() { return Collections.singletonList(own.getHostAddress()); }
        private static InetAddress at(String address) { try { return InetAddress.getByName(address); } catch (IOException never) { throw new AssertionError(never); } }
    }
}
