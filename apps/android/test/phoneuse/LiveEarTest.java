// Owns: host checks of the live ear (LiveEar) with a recognizer made of a script: the microphone's thread never waits for it, an order
// comes out once, one that ends begins again, one that cannot is said once, and nothing is heard or held after the take.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.phoneuse.CommandWords.Kind;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;

public final class LiveEarTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        listens();
        neverWaits();
        beginsAgain();
        givesUp();
        endsWithTheTake();
        System.out.println("LiveEarTest: " + assertions + " assertions passed");
    }

    /** A recognizer that does as its test says. */
    private static class Scripted implements LiveEar.Model {
        final AtomicInteger begins = new AtomicInteger(), ends = new AtomicInteger(), blocks = new AtomicInteger();
        volatile LiveEar.Told told;
        volatile short first = -1;
        @Override public boolean begin(LiveEar.Told told) throws Exception { this.told = told; begins.incrementAndGet(); return true; }
        @Override public void sound(short[] block, int count) throws Exception { first = block[0]; blocks.incrementAndGet(); }
        @Override public void end() { ends.incrementAndGet(); }
    }

    private static final class Notes implements LiveEar.Heard {
        final List<String> orders = Collections.synchronizedList(new ArrayList<>());
        final AtomicInteger none = new AtomicInteger();
        @Override public void order(Kind kind, String words) { orders.add(kind + ": " + words); }
        @Override public void none() { none.incrementAndGet(); }
    }

    private static final AtomicLong now = new AtomicLong(1_000);

    private static LiveEar ear(LiveEar.Model model, Notes notes) {
        return new LiveEar(model, new CommandWords(Collections.singleton("de")), notes, now::get);
    }

    private static void until(BooleanSupplier so, String what) throws Exception {
        long end = System.nanoTime() + 5_000_000_000L;
        while (!so.getAsBoolean() && System.nanoTime() < end) Thread.sleep(5);
        check(so.getAsBoolean(), what);
    }

    private static short[] block(int first) {
        short[] block = new short[512];
        block[0] = (short) first;
        return block;
    }

    private static void listens() throws Exception {
        Scripted model = new Scripted();
        Notes notes = new Notes();
        LiveEar ear = ear(model, notes);
        ear.start();
        ear.start();
        until(() -> model.told != null, "it begins with the take");
        check(!ear.hears() && ear.newAt() == -1, "no word yet: it can say nothing about quiet");
        short[] block = block(7);
        ear.feed(block, 512);
        block[0] = 9; // the microphone writes the next sound into the same block
        until(() -> model.blocks.get() == 1, "the sound arrives");
        check(model.first == 7, "as it was when it was fed");
        now.set(2_000);
        model.told.line("ich bin gleich da ruf bitte Anna");
        check(ear.hears() && ear.newAt() == 2_000, "words are news");
        check(notes.orders.isEmpty(), "no order yet");
        now.set(2_300);
        model.told.line("ich bin gleich da ruf bitte Anna an");
        model.told.line("ich bin gleich da ruf bitte Anna an weil");
        model.told.closed("ich bin gleich da ruf bitte Anna an weil");
        check(notes.orders.equals(Collections.singletonList("CALL: ich bin gleich da ruf bitte Anna an")), "the order once, with all before it: " + notes.orders);
        check(ear.soFar().endsWith("weil"), "and it listens on");
        ear.stop();
        until(() -> model.ends.get() >= 1, "it lets go");
        check(model.begins.get() == 1 && notes.none.get() == 0, "one begin for two starts, and the take's own end is no failure");
    }

    private static void neverWaits() throws Exception {
        AtomicInteger stuck = new AtomicInteger(), freed = new AtomicInteger();
        Scripted model = new Scripted() {
            @Override public void sound(short[] block, int count) throws Exception {
                stuck.incrementAndGet();
                try { Thread.sleep(60_000); } catch (InterruptedException end) { freed.incrementAndGet(); throw end; }
            }
        };
        LiveEar ear = ear(model, new Notes());
        ear.start();
        ear.feed(block(0), 512);
        until(() -> stuck.get() == 1, "the model holds its thread");
        long began = System.nanoTime();
        for (int i = 0; i < 20 * LiveEar.WAITING; i++) ear.feed(block(i), 512);
        long took = (System.nanoTime() - began) / 1_000_000;
        check(took < 1_000, "a stuck model costs the microphone nothing: " + took + " ms for a minute of sound");
        ear.stop();
        until(() -> freed.get() == 1 && model.ends.get() >= 1, "the end frees a stuck model");
        ear.feed(block(1), 512);

        Scripted slow = new Scripted();
        LiveEar late = ear(slow, new Notes());
        for (int i = 0; i < LiveEar.WAITING + 50; i++) late.feed(block(i), 512); // before it listens
        late.start();
        until(() -> slow.blocks.get() == LiveEar.WAITING, "the newest sound is kept, the oldest goes");
        check(slow.first == LiveEar.WAITING + 49, "up to the last block");
        late.stop();
    }

    private static void beginsAgain() throws Exception {
        Scripted model = new Scripted();
        Notes notes = new Notes();
        LiveEar ear = ear(model, notes);
        ear.start();
        until(() -> model.told != null, "it listens");
        LiveEar.Told before = model.told;
        before.line("ich war gestern");
        now.addAndGet(60_000);
        before.over(true);
        until(() -> model.begins.get() == 2 && model.told != before, "a recognizer that ends begins again");
        before.line("stopp");
        check(notes.orders.isEmpty(), "what the old one still says counts no more");
        model.told.line("schick Anna eine Nachricht");
        check(notes.orders.equals(Collections.singletonList("SEND: ich war gestern schick Anna eine Nachricht")), "the take goes on: " + notes.orders);
        check(notes.none.get() == 0, "no failure");
        ear.stop();
    }

    private static void givesUp() throws Exception {
        gone(new Scripted() { @Override public boolean begin(LiveEar.Told told) { begins.incrementAndGet(); return false; } }, 1, "a phone without one");
        gone(new Scripted() { @Override public boolean begin(LiveEar.Told told) { begins.incrementAndGet(); throw new IllegalStateException(); } }, 1, "one that throws");
        gone(new Scripted() { @Override public boolean begin(LiveEar.Told told) { begins.incrementAndGet(); throw new UnsatisfiedLinkError(); } }, 1, "one whose library is missing");
        gone(new Scripted() { @Override public boolean begin(LiveEar.Told told) { begins.incrementAndGet(); told.over(true); return true; } }, LiveEar.TRIES, "one that ends at once every time");
        gone(new Scripted() { @Override public boolean begin(LiveEar.Told told) { begins.incrementAndGet(); told.over(false); return true; } }, 1, "one that says there is no use");
        Scripted torn = new Scripted() {
            @Override public void sound(short[] block, int count) throws Exception { throw new java.io.IOException("broken pipe"); }
        };
        Notes notes = new Notes();
        LiveEar ear = ear(torn, notes);
        ear.start();
        for (int i = 0; i < 400 && notes.none.get() == 0; i++) { ear.feed(block(i), 512); Thread.sleep(10); }
        check(torn.begins.get() == LiveEar.TRIES && notes.none.get() == 1, "one whose pipe breaks is tried anew, then left: " + torn.begins.get());
    }

    private static void gone(Scripted model, int begins, String what) throws Exception {
        Notes notes = new Notes();
        LiveEar ear = ear(model, notes);
        ear.start();
        until(() -> notes.none.get() == 1, what + " is said");
        check(model.begins.get() == begins && model.ends.get() >= 1 && !ear.hears(), what + " is let go after " + begins + ": " + model.begins.get());
        ear.feed(block(1), 512);
        ear.stop();
        Thread.sleep(20);
        check(notes.none.get() == 1, what + " is said once");
    }

    private static void endsWithTheTake() throws Exception {
        Scripted model = new Scripted();
        Notes notes = new Notes();
        LiveEar ear = ear(model, notes);
        ear.start();
        until(() -> model.told != null, "it listens");
        ear.stop();
        ear.stop();
        model.told.line("stopp");
        model.told.over(true);
        ear.feed(block(1), 512);
        until(() -> model.ends.get() >= 1, "let go");
        Thread.sleep(LiveEar.REST_MS + 50);
        check(notes.orders.isEmpty() && notes.none.get() == 0 && model.begins.get() == 1 && !ear.hears(), "after the end there is nothing");

        Scripted never = new Scripted();
        LiveEar unused = ear(never, notes);
        unused.stop();
        unused.start();
        Thread.sleep(20);
        check(never.begins.get() == 0, "a take that ended before it began starts none");
    }
}
