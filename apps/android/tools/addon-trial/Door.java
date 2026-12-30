package com.autark.trial;

import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaRecorder;
import android.os.Binder;
import android.os.IBinder;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import android.view.SurfaceControlViewHost;

/** The one way in, only for an app with our signature. */
public final class Door extends Service {
    static final int STATE = 1, READ = 2, TAP = 3, FRAME = 4, PICTURE = 5, MIKE = 6, HEARD = 7;

    @Override public IBinder onBind(Intent intent) {
        return new Binder() {
            @Override protected boolean onTransact(int code, Parcel in, Parcel out, int flags) throws RemoteException {
                if (code < STATE || code > HEARD) return super.onTransact(code, in, out, flags);
                if (getPackageManager().checkSignatures(Process.myUid(), Binder.getCallingUid()) != PackageManager.SIGNATURE_MATCH) throw new SecurityException("not ours");
                Hand hand = Hand.now;
                if (code == STATE) { out.writeInt(hand != null ? 1 : 0); return true; }
                if (hand == null) throw new IllegalStateException("accessibility is off");
                long who = Binder.clearCallingIdentity(); // from here on the add-on acts as itself
                try {
                    long from = System.nanoTime();
                    if (code == READ) {
                        int at = out.dataPosition(); out.writeInt(0); out.writeLong(0);
                        int count = hand.read(out), end = out.dataPosition();
                        out.setDataPosition(at); out.writeInt(count); out.writeLong(System.nanoTime() - from); out.setDataPosition(end);
                    }
                    if (code == TAP) { boolean went = hand.tap(in.readInt(), in.readInt()); out.writeInt(went ? 1 : 0); out.writeLong(System.nanoTime() - from); }
                    if (code == FRAME) out.writeStrongBinder(hand.frame(in.readInt()));
                    if (code == PICTURE) hand.picture(SurfaceControlViewHost.SurfacePackage.CREATOR.createFromParcel(in));
                    if (code == MIKE) out.writeString(Hand.MIKE.start(MediaRecorder.AudioSource.VOICE_RECOGNITION));
                    if (code == HEARD) out.writeString(Hand.MIKE.silenced());
                } catch (InterruptedException error) { throw new IllegalStateException(error);
                } finally { Binder.restoreCallingIdentity(who); }
                return true;
            }
        };
    }
}
