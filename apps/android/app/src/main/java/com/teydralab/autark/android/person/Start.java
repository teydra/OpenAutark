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
import java.util.function.Consumer;

import com.teydralab.autark.android.ConnectionAddress;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.NetworkWake;

public final class Start {
    public static final String PAGE = "page";
    public static final String KEEP = "keep";

    private static Running running;
    private static Parts parts;
    /** The page hears here that there is something new; on My ID's thread. */
    private static volatile Runnable changed = () -> {};

    private Start() {}

    /** On My ID's thread, with or without a page. Null means take the notice away. */
    private static volatile Consumer<String> notice = kind -> {};

    /** This phone's companies as far as My ID may know them; asked on My ID's thread. */
    public interface Shelf {
        int count(Context app);
        /** The public keys of the held ones. */
        Collection<String> held(Context app);
        /** A company another device gave, `seed` being this phone's key for it and `ref` its place there. Answers its id here, null: not stored. */
        void store(Context app, Object grant, String company, byte[] seed, String ref, Consumer<String> stored);
        /** Who the person is, as another of their devices says; true: the picture of its digest is wanted (MyIdService.Host). */
        default boolean person(Context app, Profile said, String picture) { return false; }
    }

    /** A page that comes back finds connections that may have slept. */
    public static void hold(Context context, String who, Shelf companies, Consumer<String> ring) {
        if (Parts.ON) notice = ring;
        if (Parts.ON && at(context.getApplicationContext(), companies).hold(who) && PAGE.equals(who)) wake();
    }

    public static void let(String who) {
        Running here = here();
        if (here != null) here.let(who);
    }

    /** The phone woke, or its network changed. */
    public static void wake() { with(MyIdService::wake); }

    /** False: My ID is off or does not run now, and `work` never runs. */
    public static boolean with(Consumer<MyIdService> work) {
        Running here = here();
        return here != null && here.with(work);
    }

    /** Null: no page is there. */
    public static synchronized void onChanged(Runnable page) { changed = page == null ? () -> {} : page; }
    public static synchronized void offChanged(Runnable page) { if (changed == page) changed = () -> {}; }

    /** Null while My ID is off: nobody made one. */
    private static synchronized Running here() { return running; }

    private static synchronized Running at(Context app, Shelf companies) {
        if (running == null) running = new Running(Parts.ON, () -> made(app, companies));
        return running;
    }

    private static Running.Made made(Context app, Shelf companies) {
        Loop loop = new Loop();
        NetworkWake.also(app, Start::wake);
        MyIdService.Host host = new MyIdService.Host() {
            @Override public Notes.Card card() { return new Notes.Card(name(), Notes.Card.PHONE); }
            @Override public int companies() { return companies.count(app); }
            @Override public Collection<String> held() { return companies.held(app); }
            @Override public void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) { companies.store(app, grant, company, seed, ref, stored); }
            @Override public boolean person(Profile said, String picture) { return companies.person(app, said, picture); }
            @Override public void changed() { changed.run(); }
            @Override public void ring(String kind) { notice.accept(kind); }
        };
        return new Running.Made(loop, () -> {
            WifiManager.MulticastLock lock = lock(app);
            return new MyIdService(parts(app), System::currentTimeMillis, loop, Crypto::random, Math::random, host,
                Meeting.over(ConnectionAddress.DEFAULT_RELAY, loop, loop.io()),
                () -> new LanNet(loop, loop.io(), LanNet.Where.PHONE, () -> held(lock, true), () -> held(lock, false)));
        }, () -> { NetworkWake.also(app, null); loop.stop(); });
    }

    /** One for the process, whichever start comes first: a second would be a second that speaks for the key. */
    private static synchronized Parts parts(Context app) {
        if (parts == null) parts = Parts.open(Parts.ON, () -> new FolderDisk(new File(app.getNoBackupFilesDir(), FolderDisk.FOLDER)), KeystoreSeal::new, System::currentTimeMillis, Crypto::random);
        return parts;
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
