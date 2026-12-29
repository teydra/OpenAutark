// My ID between two phones over the public relays (29.12.2026): whole devices on threads of their own (Device), small relays in this process,
// a fake data channel, no meeting server and no common network. Two that know each other, a first meeting (the new one shows the steps that
// let it in), and one that was taken out while it was away.
// Not here: the exchange itself (relay/find/FindTest), the rules for the steps (relay/find/FindClassesTest).
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.OwnRelays;
import com.teydralab.autark.android.relay.find.PlayedPc;
import java.util.ArrayList;
import java.util.List;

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
                check(devices(b) == devices(c), "and both have the same devices: " + devices(b) + ", " + devices(c) + ", before " + before + " steps");
                check(world.remembers.size() >= 2, "the pairs remember that they know the relays");
            } finally {
                for (Device each : on) each.end();
            }
        }
        System.out.println("person found: " + checks + " checks");
        System.exit(0);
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
        while (!yes.is() && System.currentTimeMillis() < until) Thread.sleep(50);
        check(yes.is(), what);
    }

    private static void check(boolean yes, String what) {
        checks++;
        if (!yes) throw new AssertionError(what);
    }
}
