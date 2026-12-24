// Owns: the way between the app's own process and the one an agent's code runs in (android:process=":code"): the numbers of the
// calls, who may call, and the running code's side of it (Host). The app hands over the code; everything the code needs from the
// app or the person comes back over this one door.
// Never: a call from another app (both ends look at the caller's user id), or what the code brought in a log.
package com.teydralab.autark.android.code;

import android.content.IntentSender;
import android.os.Binder;
import android.os.IBinder;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import java.nio.charset.StandardCharsets;

final class CodeWire {
    /** App to code: the host's door, the folder of its own this company's code has, the code. */
    static final int RUN = IBinder.FIRST_CALL_TRANSACTION;
    /** Code to app. All of them wait for the answer. */
    static final int STARTED = IBinder.FIRST_CALL_TRANSACTION + 1, LOG = STARTED + 1, ASK = STARTED + 2, CONFIRM = STARTED + 3,
        WINDOW = STARTED + 4, DONE = STARTED + 5, FAILED = STARTED + 6;
    static final String NAME = "com.teydralab.autark.android.code";
    /** Over what an answer may hold, so the app sees that it has to cut; far under what one Binder call can carry. */
    static final int RESULT_BYTES = CodeRules.ANSWER_BYTES + 32 * 1024;

    private CodeWire() { }

    static boolean own() { return Binder.getCallingUid() == Process.myUid(); }

    static void text(Parcel to, String text, int most) { to.writeByteArray(CodeRules.utf8(text, most)); }
    static String text(Parcel from) {
        byte[] bytes = from.createByteArray();
        return bytes == null ? "" : new String(bytes, StandardCharsets.UTF_8);
    }

    /** The app, seen from the running code. When it is gone nobody waits for this process any more, so it ends. */
    static final class Host {
        private final IBinder door;

        Host(IBinder door) throws RemoteException {
            this.door = door;
            door.linkToDeath(() -> Process.killProcess(Process.myPid()), 0);
        }

        private interface Fill { void in(Parcel data); }

        private <T> T call(int what, Fill fill, java.util.function.Function<Parcel, T> read) {
            Parcel data = Parcel.obtain(), reply = Parcel.obtain();
            try {
                data.writeInterfaceToken(NAME);
                fill.in(data);
                if (!door.transact(what, data, reply, 0)) throw new IllegalStateException("The app did not take the call.");
                reply.readException();
                return read.apply(reply);
            } catch (RemoteException gone) {
                Process.killProcess(Process.myPid());
                throw new IllegalStateException(gone);
            } finally { data.recycle(); reply.recycle(); }
        }

        void started() { call(STARTED, data -> data.writeInt(Process.myPid()), reply -> null); }

        /** One line of the log; false once there is no more room, so a loop that logs costs nothing further. */
        boolean log(String line) { return call(LOG, data -> text(data, line, CodeRules.ANSWER_BYTES), reply -> reply.readInt() != 0); }

        /** 'granted', 'denied' or 'blocked'. Waits for the person. */
        String ask(String[] permissions) { return answer(call(ASK, data -> data.writeStringArray(permissions), Host::said)); }

        /** Android's own question for something like the trash; true when the person said yes. */
        boolean confirm(IntentSender question) { return "yes".equals(answer(call(CONFIRM, data -> question.writeToParcel(data, 0), Host::said))); }

        /** Autark's window on the screen, for what Android gives an app only then. */
        void window(boolean open) { answer(call(WINDOW, data -> data.writeInt(open ? 1 : 0), Host::said)); }

        void done(String result) { call(DONE, data -> text(data, result, RESULT_BYTES), reply -> null); }

        void failed(String message, int line) {
            call(FAILED, data -> { text(data, message, 32 * 1024); data.writeInt(line); }, reply -> null);
        }

        private static String[] said(Parcel reply) { return new String[]{reply.readString(), reply.readString()}; }

        private static String answer(String[] said) {
            if (said[1] != null) throw new CodeScript.Problem(said[1]);
            return said[0];
        }
    }
}
