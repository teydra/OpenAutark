// The person's own devices on this network, without the internet (My ID, 24.12.2026), as the desktop's runtime/person/near.ts: a small
// question goes to every device here and only a device of the same My ID that knows the asking one answers; then one dials the other, and
// what decides is the same as over the meeting server: both prove their device keys, and each must stand in the other's list.
// A new device that has the number asks on the same port and at the same door, with words of its own (NearAskWords).
// Owns: when it asks (while it knows somebody to ask for), which answers count, where a device was heard, how many messages are looked at
// in a second, where a new device finds this phone.
// Never: whom a line is kept with (Links), what a request to join is worth (Desk), the sockets (Net), the network of a company.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Pipe;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

final class Near implements Links.Way, Net.Hears {
    /** A question can get lost, so it goes out twice. */
    static final long AGAIN_MS = 1_000;
    /** Messages looked at per second: more than a home has, too few to keep a phone busy. */
    static final int MAX_ASKED = 50;

    /** What it asks of My ID. */
    interface Hear {
        /** Fingerprints of the devices this one keeps in touch with. */
        List<String> known();
        void incoming(Pipe pipe, String address, Consumer<Boolean> proven);
        /** The device with this fingerprint was heard at a place where it was not before. */
        void found(String fp);

        // new devices that ask to join
        /** The number they must know; null: nobody comes in now. */
        String number();
        /** One more of them from this address; false: too often. */
        boolean takeAsk(String address);
        /** What they hear of this phone first; null: nothing now. */
        Map<String, Object> me();
        void knock(Desk.Knocked knock);
        /** One was sent away because the places are taken. */
        void full(String address);
    }

    private static final class Place {
        final String address;
        final int port;
        Place(String address, int port) { this.address = address; this.port = port; }
    }

    private final Net net;
    private final Timers timers;
    private final LongSupplier clock;
    private final Chance chance;
    /** The long form of the My ID, and this phone's fingerprint. */
    private final String longForm;
    private final String self;
    private final Hear hear;
    private final Map<String, Place> where = new HashMap<>();
    private int port;
    private String nonce = "";
    private Object again;
    /** There was nobody to ask for when it last wanted to ask. */
    private boolean alone = true;
    private long second = -1;
    private int asked;
    private boolean stopped;

    Near(Net net, Timers timers, LongSupplier clock, Chance chance, String longForm, String self, Hear hear) {
        this.net = net;
        this.timers = timers;
        this.clock = clock;
        this.chance = chance;
        this.longForm = longForm;
        this.self = self;
        this.hear = hear;
        net.start(this);
    }

    /** The way to a device that was heard here; the place is forgotten when it leads nowhere. */
    @Override public boolean open(String fp, Consumer<Pipe> then) {
        Place at = where.get(fp);
        if (at == null) return false;
        net.dial(at.address, at.port, then, () -> { if (where.get(fp) == at) where.remove(fp); });
        return true;
    }

    /** Ask as at a start each time the first other device comes. */
    @Override public void needed(boolean hasPeers) {
        if (!hasPeers) {
            alone = true;
            cancelRepeat();
        } else if (alone) ask(true);
    }

    /** Where a line reaches this phone; 0: nowhere yet. */
    int port() { return port; }

    /** The same as a scanned code says it, "address:port"; none while there is no port. */
    List<String> places() {
        List<String> all = new ArrayList<>();
        for (String address : net.own()) if (all.size() < ScanCode.MOST_PLACES && Net.here(address, port)) all.add(address + ":" + port);
        return all;
    }

    /** The phone woke, or its network is another one. */
    void refresh() {
        where.clear();
        net.look();
        ask(true);
    }

    void stop() {
        stopped = true;
        cancelRepeat();
        where.clear();
        net.stop();
    }

    // ------------------------------------------------------------------ what comes in

    @Override public void listens(int port) {
        this.port = port;
        ask(true);
    }

    @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) {
        if (stopped) { pipe.close(); proven.accept(false); return; }
        hear.incoming(pipe, address, proven);
    }

    @Override public boolean asks(String target) { return !stopped && NearAskWords.mayAsk(target, number()); }
    @Override public boolean takes(String address) { return hear.takeAsk(address); }
    @Override public void full(String address) { hear.full(address); }
    @Override public void asked(Pipe pipe, String address) {
        if (stopped) { pipe.close(); return; }
        Map<String, Object> me;
        try { me = hear.me(); } catch (RuntimeException notNow) { me = null; } // the key cannot sign at the moment
        NearAsked.hear(pipe, me, timers, (talk, e, c) -> hear.knock(new Desk.Knocked(talk, e, c, address)));
    }

    /** Null also while the record cannot be read. */
    private String number() { try { return hear.number(); } catch (RuntimeException notNow) { return null; } }

    @Override public void message(byte[] data, String address, int from) {
        if (stopped || port == 0 || !Net.here(address, from) || !room()) return;
        NearWords words = NearWords.in(data, data.length);
        if (words == null) { who(data, address, from); return; }
        if (words.answers && !words.nonce.equals(nonce)) return;
        String fp;
        try { fp = words.from(longForm, hear.known()); } catch (RuntimeException notNow) { return; } // the record cannot be read at the moment: it asks again
        if (fp == null) return; // not one of this person's, or one this phone does not know yet
        if (!words.answers) net.answer(NearWords.say(true, words.nonce, port, longForm, self), address, from);
        Place before = where.get(fp);
        where.put(fp, new Place(address, words.port));
        if (before == null || !before.address.equals(address) || before.port != words.port) hear.found(fp);
    }

    /** A new device asks who has the number. */
    private void who(byte[] data, String address, int from) {
        String number = number(), asked = number == null ? null : NearAskWords.whoIn(data, number);
        if (asked != null) net.answer(NearAskWords.here(number, asked, port), address, from);
    }

    private boolean room() {
        long now = Math.floorDiv(clock.getAsLong(), 1_000L);
        if (now != second) { second = now; asked = 0; }
        return ++asked <= MAX_ASKED;
    }

    private void cancelRepeat() {
        if (again != null) timers.clear(again);
        again = null;
    }

    private void ask(boolean twice) {
        cancelRepeat();
        if (stopped || port == 0) return;
        try { alone = hear.known().isEmpty(); } catch (RuntimeException notNow) { /* the record cannot be read at the moment: as it was */ }
        if (alone) return;
        if (twice) nonce = NearWords.newNonce(chance);
        net.ask(NearWords.say(false, nonce, port, longForm, self));
        if (twice) again = timers.set(() -> ask(false), AGAIN_MS);
    }
}
