// Owns: when this phone tries to tell a PC its kept wishes (LeaveWishes, 2.1.118): for as long as the app is in front, for
// TRY_MS after it went behind and when the network came back while the process lives (it does with other companies on the
// phone: KeepAlive), and else as one job of Android's scheduler that needs a network, survives a restart of the phone and
// grows its pauses itself (30 min … 5 h, so about five tries a day at most) – no notice, no service, also with no company left.
// One thread and one connection per device key (relay/LeaveTeller; the meeting server knows a key once, so wishes that share
// one take turns), none for a company that still stands on the list (its link asks).
// Never: shows anything, deletes a company, or keeps the job once no wish is left.
package com.teydralab.autark.android;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.util.Log;
import com.teydralab.autark.android.relay.LeaveTeller;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;

public final class LeaveJob extends JobService {
    private static final int ID = 2118;
    private static final long TRY_MS = 60_000;
    /** The company's own connection just ended, or the one on screen just starts: a try waits this long. */
    private static final long SETTLE_MS = 2_000;
    /** How long one of several wishes with the same device key is tried before the next one, and the pause after each round of them. */
    private static final long TURN_MS = 20_000, ROUND_MS = 30_000, ROUND_MAX_MS = 5 * 60_000L;
    private static final long PAUSE_MS = 30 * 60_000L;
    /** A network that comes and goes behind the app starts no more tries than this. */
    private static final long NETWORK_GAP_MS = 5 * 60_000L;

    private static final Object LOCK = new Object();
    /** The device keys whose wishes are told now. */
    private static final Set<String> RUNNING = new HashSet<>();
    private static volatile boolean front;
    private static volatile long until;
    private static ConnectivityManager.NetworkCallback network;
    private static LeaveJob job;
    private static JobParameters asked;

    /** The app came to the front (true) or went behind (false). */
    static void front(Context context, boolean inFront) {
        front = inFront;
        until = System.currentTimeMillis() + TRY_MS;
        if (inFront) tell(context);
    }

    /** Every wish that waits is tried now, unless it already is; without one, nothing of this is left behind. */
    static void tell(Context context) {
        Context app = context.getApplicationContext();
        LeaveWishes wishes = CompanyLink.wishes(app);
        synchronized (LOCK) {
            wishes.tidy(System.currentTimeMillis());
            List<LeaveWishes.Wish> due = wishes.due();
            if (due.isEmpty()) { if (RUNNING.isEmpty()) rest(app, false); return; }
            until = System.currentTimeMillis() + TRY_MS;
            for (LeaveWishes.Wish wish : due) {
                String key = key(wish.paired);
                if (!RUNNING.add(key)) continue;
                Thread tries = new Thread(() -> turns(app, wishes, key), "autark-leaving");
                tries.setDaemon(true);
                tries.start();
            }
            schedule(app);
            watchNetwork(app);
        }
    }

    static boolean inFront() { return front; }

    /** True while a wish with the device key of `paired` is told. */
    static boolean telling(PhoneConnection.Paired paired) { synchronized (LOCK) { return RUNNING.contains(key(paired)); } }

    private static String key(PhoneConnection.Paired paired) { return paired.relay + ' ' + paired.seed; }

    private static List<LeaveWishes.Wish> dueOf(LeaveWishes wishes, String key) {
        List<LeaveWishes.Wish> out = wishes.due();
        out.removeIf(wish -> !key.equals(key(wish.paired)));
        return out;
    }

    private static boolean goOn() { return front || System.currentTimeMillis() < until; }

    /** The wishes of one device key: a single one stays connected, several take turns until each was told or said no to. */
    private static void turns(Context app, LeaveWishes wishes, String key) {
        try {
            Thread.sleep(SETTLE_MS);
            Set<Long> no = new HashSet<>(); // by their time: every PC of it that was there said no
            for (long pause = ROUND_MS; goOn(); pause = Math.min(ROUND_MAX_MS, pause * 2)) {
                List<LeaveWishes.Wish> due = dueOf(wishes, key);
                due.removeIf(wish -> no.contains(wish.at));
                if (due.isEmpty()) break;
                for (LeaveWishes.Wish wish : due) if (one(wishes, wish, due.size() == 1 ? () -> dueOf(wishes, key).size() <= 1 + no.size() : turn())) no.add(wish.at);
                if (due.size() > 1) for (long end = System.currentTimeMillis() + pause; goOn() && System.currentTimeMillis() < end;) Thread.sleep(500);
            }
        } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
        catch (RuntimeException error) { Log.w("Autark", "leaving: a try failed: " + error.getClass().getName()); }
        synchronized (LOCK) {
            RUNNING.remove(key);
            if (RUNNING.isEmpty()) rest(app, !wishes.due().isEmpty());
        }
    }

    private static BooleanSupplier turn() {
        long end = System.currentTimeMillis() + TURN_MS;
        return () -> System.currentTimeMillis() < end;
    }

    /** One wish, for as long as `mine` says; true when it ended by itself without a PC that took it. */
    private static boolean one(LeaveWishes wishes, LeaveWishes.Wish wish, BooleanSupplier mine) {
        Set<String> away = new HashSet<>();
        LeaveTeller.End end = LeaveTeller.tell(wish.paired, wish.at, wish.alone, away, () -> CompanyLink.sharing(wish.paired), () -> goOn() && mine.getAsBoolean() && wishes.open(wish.id, wish.at),
                line -> Log.i("AutarkRelay", line));
        boolean itself = goOn() && mine.getAsBoolean();
        Log.i("AutarkRelay", "leaving: " + end);
        synchronized (LOCK) {
            if (!wishes.open(wish.id, wish.at)) return false; // withdrawn meanwhile
            if (end == LeaveTeller.End.TOLD) { wishes.told(wish.id); wishes.tidy(System.currentTimeMillis()); }
            else if (end == LeaveTeller.End.TURNED_AWAY) wishes.turnedAway(wish.id, away, System.currentTimeMillis());
        }
        return itself && end != LeaveTeller.End.TOLD;
    }

    /** No try runs any more; `more`: a wish still waits. */
    private static void rest(Context app, boolean more) {
        LeaveJob running = job;
        JobParameters params = asked;
        job = null;
        asked = null;
        if (running != null) running.jobFinished(params, more); // true: the scheduler comes again after its grown pause
        if (more) { if (running == null) schedule(app); return; }
        app.getSystemService(JobScheduler.class).cancel(ID);
        if (network == null) return;
        try { app.getSystemService(ConnectivityManager.class).unregisterNetworkCallback(network); } catch (RuntimeException ignored) { /* gone already */ }
        network = null;
    }

    /** One job for all wishes; one that waits keeps the pause it has grown to. */
    private static void schedule(Context app) {
        JobScheduler jobs = app.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) != null) return;
        JobInfo next = new JobInfo.Builder(ID, new ComponentName(app, LeaveJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(PAUSE_MS / 2).setBackoffCriteria(PAUSE_MS, JobInfo.BACKOFF_POLICY_EXPONENTIAL).setPersisted(true).build();
        if (jobs.schedule(next) != JobScheduler.RESULT_SUCCESS) Log.w("Autark", "leaving: the job was not taken; the next start of the app tries again");
    }

    private static void watchNetwork(Context app) {
        if (network != null) return;
        long[] last = { System.currentTimeMillis() }; // it reports the network that is there at once
        network = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network now) {
                if (System.currentTimeMillis() - last[0] < NETWORK_GAP_MS) return;
                last[0] = System.currentTimeMillis();
                tell(app);
            }
        };
        try { app.getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(network); }
        catch (RuntimeException error) { network = null; }
    }

    @Override public boolean onStartJob(JobParameters params) {
        synchronized (LOCK) {
            tell(this);
            if (RUNNING.isEmpty()) return false; // nothing waits any more
            job = this;
            asked = params;
            return true; // rest() ends it
        }
    }

    /** Android takes the time back (no network, or its limit): the try ends, the job comes again. */
    @Override public boolean onStopJob(JobParameters params) {
        synchronized (LOCK) { job = null; asked = null; }
        if (!front) until = 0;
        return true;
    }
}
