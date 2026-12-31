// Owns: one question to the control add-on and its answer (hand/…/HandCode has the numbers). The add-on away, its switch off or a node
// gone is an ordinary answer here, "none", as Android's own accessibility calls give it. Never: decides what may be asked.
package com.teydralab.autark.android.phoneuse;

import android.os.IBinder;
import android.os.Parcel;
import android.os.RemoteException;
import android.util.Log;

final class HandDoor {
    interface Write { void to(Parcel in); }
    interface Read<T> { T from(Parcel out); }

    static final Write NOTHING = (in) -> { };
    private static volatile IBinder door;
    private static volatile int version;

    private HandDoor() { }

    static void open(IBinder to, int its) { version = its; door = to; }
    static void close() { door = null; }
    static boolean there() { return door != null; }
    /** What the add-on on this phone knows: it stays the one that was installed first. */
    static int version() { return version; }

    static <T> T ask(int code, Write write, Read<T> read, T none) {
        IBinder to = door;
        if (to == null) return none;
        Parcel in = Parcel.obtain(), out = Parcel.obtain();
        try {
            write.to(in);
            if (!to.transact(code, in, out, 0)) return none;
            out.readException();
            return read.from(out);
        } catch (RemoteException | RuntimeException failed) {
            Log.w("AutarkHand", code + " not answered: " + failed.getClass().getSimpleName());
            return none;
        } finally { in.recycle(); out.recycle(); }
    }

    static boolean yes(int code, Write write) { return ask(code, write, (out) -> out.readInt() != 0, false); }

    /** True: the add-on took it. */
    static boolean send(int code, Write write) { return ask(code, write, (out) -> true, false); }
}
