// Owns: My ID's place in the Android app (24.12.2026): its folder, its key store, its own network with the lock that lets broadcasts in,
// our meeting server, this phone's name, and who keeps it running – the app on the screen (PAGE) and the background service (KEEP).
// - Parts.ON is false: every call here returns at once. No key, no file, no connection, no thread, no lock.
// - The meeting server is always ours, whatever server the companies on this phone use, and the connection is My ID's own.
// - The lock is held only while the own network listens; without it many phones never hear a broadcast.
// Never: a rule (Running, MyIdService), a company's key, name or address on a connection of My ID.
// With KeystoreSeal the only file in person/ that needs Android.
package com.teydralab.autark.android.person;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.util.Log;
import java.io.File;
import java.util.Collection;
import java.util.Map;
import java.util.function.Consumer;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.clipboard.SharedClipboard;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Finding;
import com.teydralab.autark.android.relay.NetworkWake;

public final class Start {
    public static final String PAGE = "page";
    public static final String KEEP = "keep";

    private static Running running;
    private static final java.util.Map<Integer, Running> runs = new java.util.HashMap<>();
    private static final java.util.Set<String> holders = new java.util.HashSet<>();
    private static volatile int selected;

    /** Slot zero keeps the original installation. Every later user has independent notes, requests, key and company book. */
    public static int selected() { return selected; }
    public static File folder(Context app, int slot) {
        File root = app.getNoBackupFilesDir();
        return slot == 0 ? root : new File(root, "users/" + slot);
    }

    /** Called with the previous page detached. An ending service retains only its own folder and callbacks. */
    public static synchronized void select(Context context, int slot, Shelf companies) {
        if (!Parts.ON || (selected == slot && running != null)) return;
        if (running != null) for (String who : holders) running.let(who);
        notice.accept(null);
        companies.friendNotice(context.getApplicationContext(), null, null, null, null);
        runs.values().removeIf(Running::idle);
        selected = slot;
        running = null;
        Running next = at(context.getApplicationContext(), companies);
        for (String who : holders) next.hold(who);
    }
    /** The page hears here that there is something new; on My ID's thread. */
    private static volatile Runnable changed = () -> {};

    private Start() {}

    /** On My ID's thread, with or without a page. Null means take the notice away. */
    private static volatile Consumer<String> notice = kind -> {};

    /** This phone's companies as far as My ID may know them; asked on My ID's thread. */
    public interface Shelf {
        int currentUser(Context app);
        int count(Context app, int slot);
        /** The public keys of the held ones. */
        Collection<String> held(Context app);
        /** A company another device gave, `seed` being this phone's key for it and `ref` its place there. Answers its id here, null: not stored. */
        void store(Context app, int slot, Object grant, String company, byte[] seed, String ref, Consumer<String> stored);
        /** The PC of the company on screen, if that company is one of `slot`; and the keys of all of this user's (MyIdService.Host). */
        default MyIdService.Pc pc(Context app, int slot) { return null; }
        default Collection<String> mine(Context app, int slot) { return null; }
        /** Who the person is, as another of their devices says; true: the picture of its digest is wanted (MyIdService.Host). */
        default boolean person(Context app, Profile said, String picture, int slot) { return false; }
        /** What the person of `slot` is called here; null: nobody said. */
        default String name(Context app, int slot) { return null; }
        /** The person of `slot` has friends now, or none. */
        default void friends(Context app, int slot, boolean some) {}
        /** What a friend brings, for whoever does not see the page (MyIdService.Host); `kind` null: nothing of it stands any more. */
        default void friendNotice(Context app, String kind, String friend, String name, String text) {}
    }

    /** A page that comes back finds connections that may have slept. */
    public static synchronized void hold(Context context, String who, Shelf companies, Consumer<String> ring) {
        if (Parts.ON) {
            if (running == null && KEEP.equals(who)) selected = companies.currentUser(context);
            notice = ring;
            holders.add(who);
        }
        if (Parts.ON && at(context.getApplicationContext(), companies).hold(who) && PAGE.equals(who)) wake();
    }

    public static synchronized void let(String who) {
        holders.remove(who);
        Running here = here();
        if (here != null) here.let(who);
    }

    /** The phone woke, or its network changed. */
    public static void wake() { with(MyIdService::wake); }

    /** The company on screen has its PC. */
    public static void linked() { with(MyIdService::linked); }

    /** False: My ID is off or does not run now, and `work` never runs. */
    public static boolean with(Consumer<MyIdService> work) {
        Running here = here();
        return here != null && here.with(work);
    }

    /** Null: no page is there. */
    public static synchronized void onChanged(Runnable page) { changed = page == null ? () -> {} : page; }
    public static synchronized void offChanged(Runnable page) { if (changed == page) changed = () -> {}; }

    /** The page hears here what its friends bring (MyIdService.Host.friends); on My ID's thread. */
    private static volatile Consumer<Map<String, Object>> friends = event -> {};
    public static synchronized void onFriends(Consumer<Map<String, Object>> page) { friends = page; }
    public static synchronized void offFriends(Consumer<Map<String, Object>> page) { if (friends == page) friends = event -> {}; }

    /** Null while My ID is off: nobody made one. */
    private static synchronized Running here() { return running; }

    private static synchronized Running at(Context app, Shelf companies) {
        if (running == null) running = runs.computeIfAbsent(selected, slot -> new Running(Parts.ON, () -> made(app, companies, slot)));
        return running;
    }

    private static Running.Made made(Context app, Shelf companies, int slot) {
        Loop loop = new Loop();
        NetworkWake.also(app, Start::wake);
        MyIdService.Host host = new MyIdService.Host() {
            @Override public Notes.Card card() { return new Notes.Card(name(), Notes.Card.PHONE); }
            @Override public int companies() { return companies.count(app, slot); }
            @Override public Collection<String> held() { return companies.held(app); }
            @Override public void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) { if (selected == slot) companies.store(app, slot, grant, company, seed, ref, stored); else stored.accept(null); }
            @Override public MyIdService.Pc pc() { return companies.pc(app, slot); }
            @Override public Collection<String> mine() { return companies.mine(app, slot); }
            @Override public boolean person(Profile said, String picture) { return companies.person(app, said, picture, slot); }
            @Override public void changed() { if (selected == slot) changed.run(); }
            @Override public void ring(String kind) { if (selected == slot) notice.accept(kind); }
            @Override public String myName() { return companies.name(app, slot); }
            @Override public void friends(Map<String, Object> event) {
                if (event.get("state") instanceof Map<?, ?> state) companies.friends(app, slot, state.get("friends") instanceof Collection<?> some && !some.isEmpty());
                if (selected == slot) friends.accept(event);
            }
            @Override public void friendNotice(String kind, String friend, String name, String text) { if (selected == slot) companies.friendNotice(app, kind, friend, name, text); }
            @Override public void clip(Object body) { if (selected == slot) SharedClipboard.receive(app, body); }
        };
        return new Running.Made(loop, () -> {
            WifiManager.MulticastLock lock = lock(app);
            return new MyIdService(parts(app, slot), System::currentTimeMillis, loop, Crypto::random, Math::random, host,
                Meeting.over(ConnectionAddress.DEFAULT_RELAY, loop, loop.io()),
                () -> new LanNet(loop, loop.io(), LanNet.Where.PHONE, () -> held(lock, true), () -> held(lock, false)), Joining.Doors.of(Finding::pairing));
        }, () -> { synchronized (Start.class) { if (selected == slot) NetworkWake.also(app, null); } loop.stop(); });
    }

    private static Parts parts(Context app, int slot) {
        return Parts.open(Parts.ON, () -> new FolderDisk(new File(folder(app, slot), FolderDisk.FOLDER)), () -> new KeystoreSeal(slot), System::currentTimeMillis, Crypto::random);
    }

    private static String name() { return (Build.MANUFACTURER + " " + Build.MODEL).trim(); }

    /** Null: a device without Wi-Fi. Not counted, so that one release is enough. */
    private static WifiManager.MulticastLock lock(Context app) {
        WifiManager wifi = app.getSystemService(WifiManager.class);
        if (wifi == null) return null;
        WifiManager.MulticastLock lock = wifi.createMulticastLock("autark-my-id");
        lock.setReferenceCounted(false);
        return lock;
    }

    /** Without the lock the own network may hear less; the meeting server still brings the devices together. */
    private static void held(WifiManager.MulticastLock lock, boolean on) {
        if (lock == null) return;
        try { if (on) lock.acquire(); else if (lock.isHeld()) lock.release(); }
        catch (RuntimeException refused) { Log.w("Autark", "my id: the network lock was refused: " + refused.getClass().getName()); }
    }
}
