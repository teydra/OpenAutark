package com.teydralab.autark.android.shell;

// Where the helper (ShellHelper, user `shell`) hands its Binder to the app, and where the app then asks it.
// Owns: the one live helper, noticing its end, and the calls to it. As a provider it is also the first thing Android makes
// when Autark's process starts, so the way back after a restart begins here (ShellReturn).
// Never: takes a helper from anyone but the user `shell`, or while full access is off and nothing is left to clear up; it stores
// and reads no data.

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Binder;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Parcel;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.os.RemoteException;
import android.os.SystemClock;
import java.io.IOException;
import java.util.List;

public final class ShellDoor extends ContentProvider {
    private static final Binder APP = new Binder();
    private static final Object LOCK = new Object();
    private static IBinder helper;

    @Override public boolean onCreate() { ShellReturn.start(getContext()); return true; }

    @Override public Bundle call(String method, String argument, Bundle extras) {
        IBinder came = extras == null ? null : extras.getBinder(ShellHelper.HELPER);
        Context context = getContext();
        if (Binder.getCallingUid() != Process.SHELL_UID || came == null || context == null || !ShellState.any(context) && !ShellState.owes(context)) return Bundle.EMPTY;
        IBinder before;
        try {
            came.linkToDeath(() -> gone(came), 0);
            long off = extras.getLong(ShellHelper.OFF, -1);
            if (off >= 0) ShellState.helperSwitchedOff(context, off); // before the helper counts as here: a look may wait for just this word
            synchronized (LOCK) { before = helper; helper = came; LOCK.notifyAll(); }
        } catch (RemoteException dead) { return Bundle.EMPTY; }
        if (before != null && before != came) tell(before);
        ShellReturn.here(context);
        FullAccess.returned(context);
        Bundle answer = new Bundle();
        answer.putBinder(ShellHelper.APP, APP);
        return answer;
    }

    private static void gone(IBinder which) {
        synchronized (LOCK) { if (helper != which) return; helper = null; }
        ShellReturn.gone();
    }

    static boolean here() { synchronized (LOCK) { return helper != null; } }

    /** Waits for a helper that was just started. */
    static boolean await(long ms) {
        long end = SystemClock.elapsedRealtime() + ms;
        synchronized (LOCK) {
            for (long left; helper == null && (left = end - SystemClock.elapsedRealtime()) > 0; ) {
                try { LOCK.wait(left); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); break; }
            }
            return helper != null;
        }
    }

    // ---------------------------------------------------------------- asking it

    /** One end of a new adb stream with the helper's rights, for this company's agents. */
    static ParcelFileDescriptor open(String device) throws IOException {
        return ask(ShellHelper.OPEN, in -> in.writeString(device), out -> out.readTypedObject(ParcelFileDescriptor.CREATOR));
    }

    /** Ends what this company's agents left running, null: every company's. */
    static void end(String device) throws IOException { ask(ShellHelper.END, in -> in.writeString(device), out -> ""); }

    /** Ends what the agents of every company but these left running. */
    static void keep(List<String> devices) throws IOException { ask(ShellHelper.KEEP, in -> in.writeStringList(devices), out -> ""); }

    static String run(String command) throws IOException { return ask(ShellHelper.RUN, in -> in.writeString(command), Parcel::readString); }

    static void trust(String bssid, String ssid) throws IOException {
        ask(ShellHelper.TRUST, in -> { in.writeString(bssid); in.writeString(ssid); }, out -> "");
    }

    /** Opens Android's pairing without its window, for the one who knows the code: its port, 0 when none showed. `search`: the app then looks
     *  for the announced one, so it opens also where the helper cannot read the ports. */
    static int pairing(String name, String code, boolean search) throws IOException {
        return ask(ShellHelper.PAIR, in -> { in.writeString(name); in.writeString(code); in.writeInt(search ? 1 : 0); }, Parcel::readInt);
    }

    static void pairingEnds() throws IOException { ask(ShellHelper.PAIRED, in -> { }, out -> ""); }

    /** The app has wireless debugging on for some seconds, or off again: should it end in between, the helper switches it off. A helper from
     *  before an update may not know this yet, and the app does it all the same. */
    static void lend(boolean on) {
        try { ask(ShellHelper.LEND, in -> in.writeInt(on ? 1 : 0), out -> ""); } catch (IOException old) { /* the note on disk stays (ShellState.wirelessOurs) */ }
    }

    static void unpair(String fingerprint) throws IOException { ask(ShellHelper.UNPAIR, in -> in.writeString(fingerprint), out -> ""); }

    static void exit() {
        IBinder last;
        synchronized (LOCK) { last = helper; helper = null; }
        if (last != null) tell(last);
    }

    private static void tell(IBinder old) {
        Parcel in = Parcel.obtain();
        try { old.transact(ShellHelper.EXIT, in, null, IBinder.FLAG_ONEWAY); } catch (RemoteException already) { /* ended */ } finally { in.recycle(); }
    }

    private interface Put { void to(Parcel in); }
    private interface Get<T> { T from(Parcel out); }

    private static <T> T ask(int code, Put put, Get<T> get) throws IOException {
        IBinder there;
        synchronized (LOCK) { there = helper; }
        if (there == null) throw new IOException("the helper is not running");
        Parcel in = Parcel.obtain(), out = Parcel.obtain();
        try {
            put.to(in);
            there.transact(code, in, out, 0);
            out.readException();
            return get.from(out);
        } catch (RemoteException | RuntimeException failed) {
            throw new IOException("the helper did not answer: " + failed, failed);
        } finally { in.recycle(); out.recycle(); }
    }

    // ---------------------------------------------------------------- a provider without data

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] arguments, String order) { return null; }
    @Override public String getType(Uri uri) { return null; }
    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] arguments) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] arguments) { return 0; }
}
