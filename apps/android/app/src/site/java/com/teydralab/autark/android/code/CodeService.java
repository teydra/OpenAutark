// Owns: the process an agent's code runs in (android:process=":code"): it takes one code from the app, gives it a thread of its
// own and tells the app when it starts. The main thread stays free, so Android's callbacks come. The app ends the process.
// Never: a second code in one process, a caller other than the app itself, or a start by an Intent (nothing here answers one).
package com.teydralab.autark.android.code;

import android.app.Service;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;
import android.os.Looper;
import android.os.Parcel;
import android.os.Process;
import android.os.RemoteException;
import java.util.concurrent.atomic.AtomicBoolean;

public final class CodeService extends Service {
    /** Room for code that calls itself deeply; the default would end the process where the engine still reports it. */
    private static final long STACK = 8L << 20;

    private static final AtomicBoolean taken = new AtomicBoolean();
    private static volatile CodeWire.Host host;
    private static volatile CodeScript script;

    @Override public void onCreate() {
        super.onCreate();
        // A mistake of the code's on a thread of Android's ends this process, but it is no crash of the app: the agent hears of it.
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            CodeWire.Host app = host;
            CodeScript running = script;
            try {
                CodeScript.Told told = running == null ? CodeScript.told(error) : running.last(error);
                if (app != null) app.failed(told.message, told.line);
            } catch (Throwable nothingMore) { /* the app sees the process end */ }
            Process.killProcess(Process.myPid());
        });
    }

    private final IBinder door = new Binder() {
        @Override protected boolean onTransact(int what, Parcel data, Parcel reply, int flags) throws RemoteException {
            if (what != CodeWire.RUN) return super.onTransact(what, data, reply, flags);
            if (!CodeWire.own()) throw new SecurityException("not Autark");
            data.enforceInterface(CodeWire.NAME);
            CodeWire.Host app = new CodeWire.Host(data.readStrongBinder());
            String folder = data.readString(), code = CodeWire.text(data);
            if (taken.compareAndSet(false, true)) new Thread(null, () -> run(app, folder, code), "agent-code", STACK).start();
            return true;
        }
    };

    private void run(CodeWire.Host app, String folder, String code) {
        host = app;
        // The engine finds its regular expressions by the thread's loader, and a thread begun by a call from another process has the system's.
        Thread.currentThread().setContextClassLoader(CodeService.class.getClassLoader());
        Looper.prepare();
        CodeContext own = new CodeContext(getApplicationContext(), folder);
        String open = CodeGate.shut(getApplicationContext(), own);
        if (open != null) { app.failed(open, 0); return; }
        CodeScript running = new CodeScript(getApplicationContext(), own, app);
        script = running;
        app.started();
        running.run(code);
    }

    @Override public IBinder onBind(Intent intent) { return door; }
}
