// Owns: one run of an agent's code from the app's side: it starts the process ":code", hands the code over, keeps the log, brings its
// questions to the person, watches the time and ends the process, whatever the code does. The PC hears one answer, when the
// process is gone and the next code may come.
// Never: the script engine, or a wait on the link's or the main thread.
package com.teydralab.autark.android.code;

import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.ServiceConnection;
import android.os.Binder;
import android.os.Build;
import android.os.IBinder;
import android.os.Parcel;
import android.os.PowerManager;
import android.os.Process;
import android.os.RemoteException;
import android.os.SystemClock;
import com.teydralab.autark.android.relay.PageLink;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class CodeRun extends Binder implements ServiceConnection, Runnable {
    private static final long START_MS = 15_000, GONE_MS = 2_000;
    /** The PC waits 80 seconds longer than the code may run. */
    private static final long BESIDE_MS = (CodeRules.QUESTION_SECONDS + 2) * 1000L;
    private static final String NOBODY = "Nobody answered the question on the phone within " + CodeRules.QUESTION_SECONDS + " seconds.";

    /** What the PC hears: an answer, or an error of the way itself. */
    private static final class End {
        final Map<String, Object> answer;
        final String code, message;

        End(Map<String, Object> answer) { this.answer = answer; code = message = null; }
        End(String code, String message) { answer = null; this.code = code; this.message = message; }
    }

    final String device, job;
    private final Context app;
    private final String by, code;
    private final int seconds;
    private final PageLink.Reply reply;
    private final Runnable free;
    private final CodeRules.Clock clock;

    // Everything below belongs to this monitor.
    private final List<String> log = new ArrayList<>();
    private int logged;
    private boolean logCut, running, again, lost;
    private IBinder door;
    private End end;
    private CodeQuestion question, window;

    /** free: the phone may take the next code; called once, just before the answer goes out. */
    CodeRun(Context app, String device, String job, String by, CodeRules.Asked asked, PageLink.Reply reply, Runnable free) {
        this.app = app;
        this.device = device;
        this.job = job;
        this.by = name(by);
        code = asked.code;
        seconds = asked.seconds;
        this.reply = reply;
        this.free = free;
        clock = new CodeRules.Clock(seconds);
    }

    /** The agent's name as the person reads it. */
    private static String name(String by) {
        String plain = by == null ? "" : by.replaceAll("[\\p{Cc}\\p{Cf}\\s]+", " ").trim();
        return plain.isEmpty() ? "An AI agent" : plain.length() > 60 ? plain.substring(0, 60).trim() + "…" : plain;
    }

    private static long now() { return SystemClock.elapsedRealtime(); }

    /** From outside: the job is over, or agents may not work here any more. */
    synchronized void stop(String code, String message) { end(new End(code, message)); }

    private synchronized void end(End with) {
        if (end != null) return;
        end = with;
        notifyAll();
    }

    // ---- The run, on a thread of its own

    @Override public void run() {
        PowerManager.WakeLock awake = app.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:agent-code");
        awake.setReferenceCounted(false);
        awake.acquire(seconds * 1000L + BESIDE_MS + START_MS);
        try {
            kill(); // one an earlier process of the app left behind
            bind();
            watch();
        } catch (InterruptedException | RuntimeException wrong) { end(new End("unavailable", "The code could not be started on this phone.")); }
        CodeQuestion asked, card;
        synchronized (this) { asked = question; card = window; }
        if (asked != null) asked.close();
        if (card != null) card.close();
        leave();
        awake.release();
        free.run();
        End came;
        synchronized (this) { came = end; }
        if (came.answer != null) reply.result(came.answer); else reply.error(came.code, came.message);
    }

    private synchronized void watch() throws InterruptedException {
        long begin = now(), last = begin + seconds * 1000L + BESIDE_MS;
        while (end == null) {
            long now = now(), left;
            if (lost) {
                lost = false;
                app.unbindService(this);
                bind();
            }
            if (!running) {
                left = begin + START_MS - now;
                if (left <= 0) { end(new End("unavailable", "The code did not start within " + START_MS / 1000 + " seconds. Try again.")); return; }
            } else {
                left = Math.min(clock.left(now), last - now);
                if (left <= 0) { end(new End("timeout", late())); return; }
                if (question != null) {
                    long open = clock.question(now);
                    if (open <= 0) question.answer(null, NOBODY);
                    left = Math.max(50, Math.min(left, open));
                }
            }
            wait(left);
        }
    }

    /** What an endless loop wrote last is the best hint there is. */
    private String late() {
        String words = "The code was still running after " + seconds + (seconds == 1 ? " second" : " seconds") + " and was ended.";
        return log.isEmpty() ? words + " It had logged nothing." : words + " Its last log line: " + CodeRules.fitting(log.get(log.size() - 1), 300);
    }

    private void bind() {
        int how = Context.BIND_AUTO_CREATE | Context.BIND_IMPORTANT | (Build.VERSION.SDK_INT >= 29 ? Context.BIND_INCLUDE_CAPABILITIES : 0);
        if (!app.bindService(new Intent(app, CodeService.class), this, how)) throw new IllegalStateException("not bound");
    }

    /** Unbound first, or Android would start the process again. */
    private void leave() {
        try { app.unbindService(this); } catch (IllegalArgumentException neverBound) { /* nothing to leave */ }
        kill();
        IBinder gone;
        synchronized (this) { gone = door; }
        for (long until = now() + GONE_MS; gone != null && gone.pingBinder() && now() < until; ) SystemClock.sleep(20);
    }

    private void kill() {
        List<ActivityManager.RunningAppProcessInfo> all = app.getSystemService(ActivityManager.class).getRunningAppProcesses();
        if (all != null) for (ActivityManager.RunningAppProcessInfo each : all) if ((app.getPackageName() + ":code").equals(each.processName)) Process.killProcess(each.pid);
    }

    // ---- The process

    @Override public void onServiceConnected(ComponentName name, IBinder service) {
        synchronized (this) {
            if (end != null || running) return; // Android may bring a dead process back; the code never runs twice
            door = service;
        }
        Parcel data = Parcel.obtain();
        try {
            service.linkToDeath(() -> died(service), 0);
            data.writeInterfaceToken(CodeWire.NAME);
            data.writeStrongBinder(this);
            data.writeString(CodeContext.folder(device));
            CodeWire.text(data, code, CodeRules.CODE_BYTES);
            service.transact(CodeWire.RUN, data, null, IBinder.FLAG_ONEWAY);
        } catch (RemoteException gone) { died(service);
        } finally { data.recycle(); }
    }

    @Override public void onServiceDisconnected(ComponentName name) { /* died() heard it */ }

    private synchronized void died(IBinder which) {
        if (which != door || end != null) return;
        if (running) end(new End(CodeRules.failed("The code ended its own process (a crash inside Android, too little memory or System.exit).", 0, log, logCut, clock.used(now()))));
        else if (again) end(new End("unavailable", "The code's process ended before the code began. Try again."));
        else {
            again = lost = true;
            door = null;
            notifyAll();
        }
    }

    // ---- What the code wants from the app

    @Override protected boolean onTransact(int what, Parcel data, Parcel out, int flags) throws RemoteException {
        if (what < CodeWire.STARTED || what > CodeWire.FAILED) return super.onTransact(what, data, out, flags);
        if (!CodeWire.own()) throw new SecurityException("not Autark");
        data.enforceInterface(CodeWire.NAME);
        String[] said = null;
        int room = -1;
        switch (what) {
            case CodeWire.STARTED: started(); break;
            case CodeWire.LOG: room = logged(CodeWire.text(data)) ? 1 : 0; break;
            case CodeWire.ASK: said = ask(data.createStringArray()); break;
            case CodeWire.CONFIRM: said = put(new CodeQuestion(CodeQuestion.Kind.CONFIRM, null, IntentSender.CREATOR.createFromParcel(data), by)); break;
            case CodeWire.WINDOW: said = window(data.readInt() != 0); break;
            case CodeWire.DONE: done(CodeWire.text(data)); break;
            default: failed(CodeWire.text(data), data.readInt());
        }
        if (out == null) return true;
        out.writeNoException();
        if (room >= 0) out.writeInt(room);
        if (said != null) { out.writeString(said[0]); out.writeString(said[1]); }
        return true;
    }

    private synchronized void started() {
        running = true;
        clock.start(now());
        notifyAll();
    }

    private synchronized boolean logged(String line) {
        if (logCut || end != null) return false;
        int room = CodeRules.ANSWER_BYTES - logged;
        String kept = CodeRules.fitting(line, room);
        if (!kept.isEmpty() || line.isEmpty() && room > 3) log.add(kept);
        logged += CodeRules.size(kept);
        logCut = kept.length() < line.length() || logged >= CodeRules.ANSWER_BYTES;
        return !logCut;
    }

    private synchronized void done(String result) {
        Map<String, Object> answer;
        long ms = clock.used(now());
        try { answer = CodeRules.ran(result, log, logCut, ms); }
        catch (RuntimeException unread) { answer = CodeRules.failed("The result could not be written as JSON. Return plain values, lists and objects.", 0, log, logCut, ms); }
        end(new End(answer));
    }

    private synchronized void failed(String message, int line) { end(new End(CodeRules.failed(message, line, log, logCut, clock.used(now())))); }

    private String[] ask(String[] names) {
        CodePermits permits = new CodePermits(app, names == null ? new String[0] : names);
        if (permits.wrong != null) return new String[]{null, permits.wrong};
        return permits.open.isEmpty() ? new String[]{"granted", null}
            : put(new CodeQuestion(CodeQuestion.Kind.PERMISSIONS, permits.open.toArray(new String[0]), null, by));
    }

    private String[] window(boolean open) {
        if (open) return put(new CodeQuestion(CodeQuestion.Kind.WINDOW, null, null, by));
        CodeQuestion card;
        synchronized (this) { card = window; window = null; }
        if (card != null) card.close();
        return new String[]{"closed", null};
    }

    /** The code's clock stands still until the person answered; a card for the location only until it is there. */
    private String[] put(CodeQuestion wanted) {
        synchronized (this) {
            if (end != null) return new String[]{null, "The run has ended."};
            if (!clock.ask(now())) return new String[]{null, "The questions of this run have used up their " + CodeRules.QUESTION_SECONDS + " seconds."};
            question = wanted;
            notifyAll();
        }
        String[] said = wanted.put(app);
        synchronized (this) {
            clock.answered(now());
            question = null;
            if (wanted.kind == CodeQuestion.Kind.WINDOW && said[1] == null && end == null) window = wanted;
            else wanted.close();
            notifyAll();
        }
        return said;
    }
}
