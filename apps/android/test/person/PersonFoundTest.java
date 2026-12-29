// My ID between two phones over the public relays (29.12.2026): whole devices on threads of their own (Device), small relays in this process,
// a fake data channel, no meeting server and no common network. Two that know each other, a first meeting (the new one shows the steps that
// let it in), one that was taken out while it was away, and a pipe that gets ready while Links still tries the own network.
// Not here: the exchange itself (relay/find/FindTest), the rules for the steps (relay/find/FindClassesTest).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Found;
import com.teydralab.autark.android.relay.OwnRelays;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.find.PlayedPc;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

public final class PersonFoundTest {
    private static final String NOWHERE = "ws://127.0.0.1:1/relay";
    private static int checks;
    private static int own = 40;

    public static void main(String[] args) throws Exception {
        OwnRelays.channels();
        Phone first = phone(), second = phone(), third = phone(), out = phone();
        first.speak().begin(false);
        for (Phone each : new Phone[] {second, third, out}) each.speak();
        first.lets(second);
        first.lets(out);
        try (PlayedPc.World world = new PlayedPc.World(5)) {
            List<Device> on = new ArrayList<>();
            try {
                // The second one has the first in its list, and the first knows it: it let it in.
                Device a = device(world, first, on), b = device(world, second, on);
                within(40_000, () -> a.lines() == 1 && b.lines() == 1, "two phones find each other with no server and no common network");
                a.end();
                on.remove(a);
                within(30_000, () -> b.lines() == 0, "the first one is gone");

                // The third came in through the first, which is off: the second has never heard of it.
                first.start();
                first.speak();
                first.lets(third);
                int before = second.store.look().list.entries.size();
                Device c = device(world, third, on);
                within(60_000, () -> b.lines() == 1 && c.lines() == 1, "a first meeting: the new one shows who let it in");
                within(10_000, () -> devices(b) == devices(c), "and both have the same devices: " + devices(b) + ", " + devices(c) + ", before " + before + " steps");
                check(world.remembers.size() >= 2, "the pairs remember that they know the relays");
            } finally {
                for (Device each : on) each.end();
            }
        }
        late();
        System.out.println("person found: " + checks + " checks");
        System.exit(0);
    }

    /** Links asks the relays first, then the own network. While that one is still trying, the relays' pipe gets ready: it is the next way's at once. */
    private static void late() throws Exception {
        boolean seen = false;
        // Chance twice, one round in four is the case: this side opens the line (the smaller fingerprint), so it is at the own network at once,
        // and it makes the pipe (the smaller number of the run). The other one's turn comes after 2 s, and a pipe ready before is simply taken.
        for (int round = 0; round < 64 && !seen; round++) {
            Phone far = phone(), here = phone();
            far.speak().begin(false);
            here.speak();
            far.lets(here);
            String fp = Whom.fingerprintOf(far.me());
            if (Whom.fingerprintOf(here.me()).compareTo(fp) > 0) continue;
            List<Device> on = new ArrayList<>();
            try (PlayedPc.World world = new PlayedPc.World(5)) {
                device(world, far, on);
                OwnRelays.next(world::finding);
                Slow slow = new Slow(here);
                try {
                    within(30_000, () -> slow.holds(fp) || slow.online(fp), "a pipe over the relays, round " + round);
                    if (!slow.holds(fp)) continue;
                    check(slow.trying != null && !slow.online(fp), "the own network is still trying");
                    slow.loop.set(() -> slow.trying.accept(null), 0);
                    within(700, () -> slow.online(fp), "the pipe that was ready is taken as soon as the own network gives up");
                    seen = true;
                } finally { slow.end(); }
            } finally {
                for (Device each : on) each.end();
            }
        }
        check(seen, "one of the rounds opened the line and made the pipe on this side");
    }

    /** My ID's lines with an own network that tries until the test ends it. */
    private static final class Slow implements Line.Around {
        final Loop loop = new Loop();
        final Links links;
        final FoundOthers others;
        final Found found;
        volatile Consumer<Pipe> trying;

        Slow(Phone phone) throws Exception {
            Parts parts = Parts.open(true, () -> phone.disk, () -> phone.seal, System::currentTimeMillis, Crypto::random);
            Speaker speaker = parts.store.speak(false).speaker;
            List<Links.Way> ways = new ArrayList<>();
            links = new Links(new Line.Deps(parts.store, speaker, parts.notes, System::currentTimeMillis, this), loop, ways, () -> {});
            others = new FoundOthers(parts, speaker, links, loop, parts.store.look().me, true, () -> {});
            Field own = FoundOthers.class.getDeclaredField("found");
            own.setAccessible(true);
            found = (Found) own.get(others);
            ways.add(others::made);
            ways.add((fp, then) -> { trying = then; return true; });
            ways.add(others::waits);
            loop.set(() -> { others.follow(); links.reach(); }, 0);
        }

        boolean holds(String fp) { return OwnRelays.holds(found, fp); }
        boolean online(String fp) {
            java.util.concurrent.CompletableFuture<Boolean> is = new java.util.concurrent.CompletableFuture<>();
            loop.set(() -> { boolean yes = false; for (Whom.Pin pin : links.pins()) if (pin.fp.equals(fp)) yes = links.online(pin.pub); is.complete(yes); }, 0);
            return is.join();
        }
        void end() { loop.set(() -> { links.stop(); others.close(); }, 0); loop.stop(); }
        @Override public Notes.Card card() { return new Notes.Card("My own device", Notes.Card.PHONE); }
        @Override public void changed() { links.tell(); }
        @Override public void noted() {}
    }

    private static Phone phone() {
        Phone phone = new Phone();
        phone.clock = System.currentTimeMillis();
        return phone;
    }

    private static Device device(PlayedPc.World world, Phone phone, List<Device> on) throws Exception {
        OwnRelays.next(world::finding);
        String address = "127.0.0." + ++own;
        Device device = new Device(phone, NOWHERE, address, 47_900 + own, address);
        on.add(device);
        within(20_000, () -> device.lines() >= 0 && OwnRelays.asked(), "it runs and asks for the relays");
        return device;
    }

    private static int devices(Device of) throws InterruptedException { return ((List<?>) of.get().get("devices")).size(); }

    private interface Yes { boolean is() throws Exception; }

    private static void within(long ms, Yes yes, String what) throws Exception {
        long until = System.currentTimeMillis() + ms;
        while (!yes.is() && System.currentTimeMillis() < until) Thread.sleep(5);
        check(yes.is(), what);
    }

    private static void check(boolean yes, String what) {
        checks++;
        if (!yes) throw new AssertionError(what);
    }
}
