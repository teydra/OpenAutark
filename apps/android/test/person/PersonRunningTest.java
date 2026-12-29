// When My ID runs on a phone: never while it is off, else from the first who needs it to the last, and one at a time – two would be two that speak
// for one key.
package com.teydralab.autark.android.person;

import static com.teydralab.autark.android.person.People.check;
import static com.teydralab.autark.android.person.People.equal;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

public class PersonRunningTest {
    /** One phone, its clock and what happened in which order. */
    private static final class App {
        final Time time = new Time(1_000_000);
        final Phone phone;
        final List<String> said = new ArrayList<>();
        final Running running;
        int made;

        App(boolean on, boolean begun) {
            phone = begun ? Phone.begun() : new Phone();
            Parts parts = Parts.open(true, () -> phone.disk, () -> phone.seal, () -> time.at, Crypto::random);
            running = new Running(on, () -> {
                int nr = ++made;
                said.add("made " + nr);
                return new Running.Made(time, () -> service(parts), () -> said.add("end " + nr));
            });
        }

        private MyIdService service(Parts parts) {
            return new MyIdService(parts, () -> time.at, time, Crypto::random, () -> 0.5, new MyIdService.Host() {
                @Override public Notes.Card card() { return new Notes.Card("Phone", Notes.Card.PHONE); }
                @Override public int companies() { return 0; }
                @Override public void changed() {}
            }, then -> { said.add("dial"); time.post(() -> then.accept(null)); }, () -> null);
        }

        void settle() { time.until(time.at); }

        /** Null: nobody answered, because nothing runs. */
        String is() {
            String[] is = {null};
            running.with(service -> service.get(new MyIdService.Answer() {
                @Override public void is(java.util.Map<String, Object> answer) { is[0] = (String) answer.get("is"); }
                @Override public void no(PersonError why) { is[0] = why.code; }
            }));
            settle();
            return is[0];
        }
    }

    public static void main(String[] args) throws Exception {
        off();
        holders();
        again();
        thread();
        afterStop();
        queuedDial();
        blockedWriter();
        stopSearch();
        System.out.println("person running: " + People.assertions + " checks");
    }

    private static void off() {
        App app = new App(false, true);
        int files = app.phone.disk.files.size();
        check(!app.running.hold("page"), "off: it does not run");
        app.running.hold("keep");
        check(!app.running.with(service -> { throw new AssertionError("a service"); }), "off: there is no service");
        app.running.let("page");
        app.running.let("keep");
        app.time.until(3_600_000);
        equal(Collections.emptyList(), app.said, "off: nobody asked for a thread, a key or a connection");
        equal(0, app.time.waiting(), "off: no timer");
        equal(files, app.phone.disk.files.size(), "off: no file");
    }

    private static void holders() {
        App app = new App(true, true);
        check(!app.running.hold("page"), "it begins now");
        app.settle();
        equal("in", app.is(), "it runs");
        check(app.running.hold("keep"), "it ran already");
        check(app.running.hold("keep"), "asked twice by the same one");
        app.running.let("page");
        app.running.let("page");
        app.settle();
        equal("in", app.is(), "one of two is gone: it goes on");
        equal(1, app.made, "one service");
        app.running.let("keep");
        check(!app.running.idle(), "switching back must still wait for the previous service");
        app.settle();
        check(app.running.idle(), "this slot can be forgotten now");
        check(!app.running.with(service -> {}), "the last one is gone: there is none");
        equal("end 1", app.said.get(app.said.size() - 1), "its thread ends last");
        app.time.until(app.time.at + 3_600_000);
        equal(0, app.time.waiting(), "no timer is left");
        equal(1, app.made, "and nobody began it again");
    }

    /** Back on the screen in the same moment: the new one waits until the old one gave its key back. */
    private static void again() {
        App app = new App(true, true);
        app.running.hold("page");
        app.settle();
        app.running.let("page");
        check(!app.running.hold("page"), "the old one ends right now");
        equal(1, app.made, "so the new one is not made yet");
        app.settle();
        List<String> order = new ArrayList<>(app.said);
        order.removeIf("dial"::equals);
        equal(Arrays.asList("made 1", "end 1", "made 2"), order, "one after the other");
        equal("in", app.is(), "and the new one speaks for the key");
        app.running.let("page");
        app.running.hold("page");
        app.running.let("page"); // and gone again before the old one had ended
        app.settle();
        check(!app.running.with(service -> {}), "nobody needs it: none begins");
        equal(2, app.made, "none was made for a moment that is over");
    }

    private static Running real(Loop loop, Meeting.Server server, CountDownLatch over) {
        Phone phone = Phone.begun();
        Parts parts = Parts.open(true, () -> phone.disk, () -> phone.seal, () -> phone.clock, Crypto::random);
        return new Running(true, () -> new Running.Made(loop, () -> new MyIdService(parts, () -> phone.clock, loop, Crypto::random, () -> 0.5, new MyIdService.Host() {
            @Override public Notes.Card card() { return new Notes.Card("Phone", Notes.Card.PHONE); }
            @Override public int companies() { return 0; }
            @Override public void changed() {}
        }, server, () -> null), () -> { loop.stop(); over.countDown(); }));
    }

    /** With the real thread: it is there while My ID runs, and gone afterwards. */
    private static void thread() throws Exception {
        Loop loop = new Loop();
        CountDownLatch over = new CountDownLatch(1);
        Running running = real(loop, then -> loop.io().execute(() -> then.accept(null)), over);
        running.hold("page");
        CountDownLatch asked = new CountDownLatch(1);
        String[] on = {null};
        running.with(service -> { on[0] = Thread.currentThread().getName(); asked.countDown(); });
        check(asked.await(10, TimeUnit.SECONDS), "the service is there");
        equal("autark-my-id", on[0], "on My ID's own thread");
        running.let("page");
        check(over.await(10, TimeUnit.SECONDS), "it ended");
        drained();
    }

    private static void drained() throws InterruptedException {
        long until = System.nanoTime() + 15_000_000_000L;
        while (threads() > 0 && System.nanoTime() < until) Thread.sleep(50);
        equal(0, threads(), "no thread of My ID is left");
    }

    /** The dial finished in the background after the service went away. No recipient is left to close the result. */
    private static void afterStop() {
        Loop loop = new Loop();
        Raw raw = new Raw();
        loop.stop();
        Apart.offer(loop, raw, () -> { throw new AssertionError("there is no service"); });
        check(raw.isClosed(), "a late pipe closes on its own thread");
        equal(1, raw.closes.get(), "one close for the rejected handoff");
        Time time = new Time(0);
        Time.End[] live = time.pipe();
        boolean[] got = { false };
        Apart.offer(time, live[0], () -> got[0] = true);
        time.until(time.at);
        check(got[0] && !live[0].isClosed(), "the running service takes the open pipe");
        live[0].close();
    }

    /** A write can return only when another thread closes the raw pipe. Count even a second close. */
    private static final class Raw implements Pipe {
        final CountDownLatch writing = new CountDownLatch(1);
        final CountDownLatch closed = new CountDownLatch(1);
        final AtomicInteger closes = new AtomicInteger();

        @Override public void listen(Listener listener) { throw new AssertionError("no listener after stop"); }
        @Override public boolean isClosed() { return closed.getCount() == 0; }
        @Override public void sendText(String text) { writing.countDown(); pause(closed); }
        @Override public void sendBinary(byte[] data) { sendText(""); }
        @Override public void close() { closes.incrementAndGet(); closed.countDown(); }
    }

    private static void pause(CountDownLatch resume) {
        try { resume.await(); } catch (InterruptedException end) { Thread.currentThread().interrupt(); }
    }

    /** The dial succeeds while the last holder's stop waits in the queue, not after shutdown rejected the handoff. */
    private static void queuedDial() throws Exception {
        Loop loop = new Loop();
        Raw raw = new Raw();
        CountDownLatch resume = new CountDownLatch(1);
        CountDownLatch over = new CountDownLatch(1);
        CountDownLatch handed = new CountDownLatch(1);
        CompletableFuture<Consumer<Pipe>> dial = new CompletableFuture<>();
        Running running = real(loop, then -> { dial.complete(then); pause(resume); }, over);
        running.hold("page");
        try {
            Consumer<Pipe> then = dial.get(10, TimeUnit.SECONDS);
            running.let("page");
            Apart.offer(loop, raw, () -> {
                if (over.getCount() == 0) handed.countDown();
                then.accept(new Apart(raw, loop, loop.io(), () -> {}));
            });
        } finally { resume.countDown(); }
        check(handed.await(10, TimeUnit.SECONDS), "the accepted handoff ran behind stop");
        check(raw.closed.await(10, TimeUnit.SECONDS), "the late dial's raw pipe closed");
        drained();
        equal(1, raw.closes.get(), "one close for the dial");
    }

    /** A writer is already inside send when the service closes the line and stops its event loop. */
    private static void blockedWriter() throws Exception {
        Loop loop = new Loop();
        Raw raw = new Raw();
        Apart pipe = new Apart(raw, loop, loop.io(), () -> {});
        try {
            loop.set(() -> pipe.sendText("waiting"), 0);
            check(raw.writing.await(10, TimeUnit.SECONDS), "the write began");
            loop.set(() -> { pipe.close(); loop.stop(); }, 0);
            check(raw.closed.await(Apart.CLOSE_MS + 5_000, TimeUnit.MILLISECONDS), "the close deadline released the writer");
            drained();
            equal(1, raw.closes.get(), "the writer did not close the pipe again");
        } finally { raw.closed.countDown(); loop.stop(); }
    }

    /** Discovery is still listening. Neither the repeat nor the deadline may live past its owner. */
    private static void stopSearch() {
        PersonServiceTest.World world = new PersonServiceTest.World();
        PersonServiceTest.Home phone = world.home("Phone", new Phone());
        NearAsk search = new NearAsk("test", Collections.emptyList(), () -> new PersonServiceTest.Room(phone), world.time, Crypto::random);
        search.look((found, by, way) -> {}, () -> { throw new AssertionError("an abandoned search has no consumer"); });
        check(world.time.waiting() > 0, "discovery began");
        search.stop();
        world.time.settle();
        equal(0, world.time.waiting(), "discovery timers after stop");
        search.stop();
    }

    private static int threads() {
        int count = 0;
        for (Thread one : Thread.getAllStackTraces().keySet()) if (one.getName().startsWith("autark-my-id")) count++;
        return count;
    }
}
