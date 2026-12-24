package com.teydralab.autark.android.phonepc;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import com.teydralab.autark.android.AppNotices;
import com.teydralab.autark.android.MainActivity;
import java.net.Inet4Address;
import java.util.TreeSet;

/**
 * Keeps the phone's PC running while Autark is not on the screen: a foreground service, because Android ends an app's child
 * processes soon after the app itself is no longer in front. It is there exactly as long as one PcRun is.
 * Owns: the notice with its Stop, the one that stays when it stopped for good, the wake lock – held while the Linux is set up or an
 * agent works, not all day –, the alarm for the next due work (DueAlarm), and telling the run about another network. When Android ends the app's process it begins this service
 * again, without an Intent (START_STICKY). Never: decides by itself whether it may run then (PhonePc.returns does), or is reachable for another app.
 */
public final class PhonePcService extends Service implements PcRun.Watcher {
    private static final String CHANNEL = "phonepc", STOP = "stop";
    private static final int NOTICE = 7301, FAILED = 7303;

    private PowerManager.WakeLock awake;
    private ConnectivityManager.NetworkCallback network;
    private Runnable run;
    private volatile String said;

    @Override public void onCreate() {
        super.onCreate();
        channel(this);
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:phonepc");
        awake.setReferenceCounted(false);
        network = new ConnectivityManager.NetworkCallback() {
            private Network on; private String at, names, all;
            @Override public void onLinkPropertiesChanged(Network now, LinkProperties links) { // called for every small change of the same network
                String before = at, asked = links.getDnsServers() + " " + addresses(links, true), every = addresses(links, false);
                boolean other = !now.equals(on) || !asked.equals(names), some = !every.equals(all);
                on = now; at = links.getInterfaceName(); names = asked; all = every;
                if (other) PhonePc.network(before);
                else if (some) PhonePc.nets(null); // IPv6 only: such addresses come and go by themselves, and no connection has to be made anew
            }
            @Override public void onLost(Network gone) { on = null; PhonePc.nets(at); }
        };
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(network);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) { PhonePc.off(this); if (run == null) stopSelf(); return START_NOT_STICKY; }
        if (intent == null && !PhonePc.returns(this)) { if (run == null) stopSelf(); return START_NOT_STICKY; } // Android's own restart of it
        try {
            if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE, notice("Starting"), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            else startForeground(NOTICE, notice("Starting"));
        } catch (RuntimeException refused) { // no longer on the screen: the app starts it when it is open again
            Log.w("PhonePc", "Android refused the service", refused);
            if (run == null) {
                if (OwnStart.opening()) OwnStart.refused(); else refused(this); // the waiting screen says it, or nobody would
                stopSelf();
                DueAlarm.letGo(); // nothing begins for it
            }
            return START_NOT_STICKY;
        }
        said = null; // the notice above took the place of what stood there
        forget(this);
        if (run != null && PhonePc.running()) { changed(PhonePc.last()); return START_STICKY; } // it runs already
        begin();
        return START_STICKY; // stopSelf() takes that back: only a process that ended under it brings it again
    }

    /** Its addresses with their prefix, in one order: their flags change by themselves and say nothing here. */
    private static String addresses(LinkProperties links, boolean four) {
        TreeSet<String> found = new TreeSet<>();
        for (LinkAddress one : links.getLinkAddresses()) if (!four || one.getAddress() instanceof Inet4Address) found.add(one.toString());
        return found.toString();
    }

    /** One run; a run that was switched off and is still ending goes first (PhonePc's one thread). */
    private void begin() {
        Runnable[] mine = new Runnable[1];
        mine[0] = () -> {
            if (run != mine[0]) return;
            run = null;
            if (PhonePc.last().state == PcRun.State.FAILED) getSystemService(NotificationManager.class).notify(FAILED, stopped());
            stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
        };
        run = mine[0];
        PhonePc.begin(this, this, run);
    }

    @Override public void changed(PcRun.Status status) {
        PhonePc.say(status);
        String text = words(status);
        if (text == null || text.equals(said)) return;
        said = text;
        getSystemService(NotificationManager.class).notify(NOTICE, notice(text));
    }

    /** Null: the notice goes, or stays as it is. */
    private static String words(PcRun.Status status) {
        switch (status.state) {
            case SETUP: return "Setting up its Linux" + (status.total > 0 ? " – " + PhonePc.percent(status) + " %" : "");
            case STARTING: return "Starting";
            case JOINING: return "Joining your company";
            case ON: return "On – agents can work here";
            case AGAIN: return status.why == PcRun.Why.OFFLINE ? "Waiting for a connection" : "Stopped – starting again shortly";
            default: return null;
        }
    }

    /** The person switched it on and may not be looking at the app: that it stopped for good stays until they saw it. The row in Settings says why; an own company's Settings stopped with it. */
    private Notification stopped() { return stopped(this, OwnStart.own(PhonePc.prefs(this)) ? OwnWords.failure(PhonePc.last()) : "Stopped – Settings › Devices says why"); }
    private static Notification stopped(Context context, String why) {
        return AppNotices.branded(new Notification.Builder(context, CHANNEL)).setContentTitle("Agents on this phone").setContentText(why)
            .setStyle(new Notification.BigTextStyle().bigText(why)).setContentIntent(open(context)).setAutoCancel(true).build();
    }
    /** It ended too often right after it came back by itself (BackRule): a loop must not empty the battery. */
    static void held(Context context) { stays(context, "Stopped – it ended several times in a row. Open Autark to start it again."); }
    /** Android did not let it begin while the app is not on the screen: without this the person would only find out by opening it. */
    static void refused(Context context) { stays(context, "Stopped – Android did not let it start by itself. Open Autark to start it again."); }
    private static void stays(Context context, String why) {
        channel(context);
        context.getSystemService(NotificationManager.class).notify(FAILED, stopped(context, why));
    }
    private static void channel(Context context) {
        context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Agents on this phone", NotificationManager.IMPORTANCE_LOW));
    }
    /** It starts again, or was switched off. */
    static void forget(Context context) { context.getSystemService(NotificationManager.class).cancel(FAILED); }

    private static PendingIntent open(Context context) { return PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }

    private Notification notice(String text) {
        PendingIntent stop = PendingIntent.getService(this, 0, new Intent(this, PhonePcService.class).setAction(STOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return AppNotices.branded(new Notification.Builder(this, CHANNEL)).setContentTitle("Agents on this phone").setContentText(text)
            .setContentIntent(open(this)).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(new Notification.Action.Builder(null, "Stop", stop).build()).build();
    }

    /** No end of its own: an agent may work for hours, and the run lets go when none does, when the runtime ends and at Stop. */
    @SuppressLint("WakelockTimeout")
    @Override public void awake(boolean on) { if (on) awake.acquire(); else if (awake.isHeld()) awake.release(); }
    @Override public void joined() { PhonePc.joined(this); }
    @Override public void grant(String line) { OwnStart.grant(this, line); }
    @Override public void peer(int port) { OwnStart.peer(port); }
    @Override public void due(long at) { DueAlarm.set(this, at); }
    @Override public void program(PcRun.Program now) { PhonePc.program(now); }
    @Override public void log(String line, Throwable why) { Log.w("PhonePc", line, why); }

    @Override public void onDestroy() {
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(network);
        if (run != null) PhonePc.pause(); // Android ends the service, not the person: the switch stays on, and the alarm too
        else DueAlarm.set(this, 0); // switched off, or stopped for good
        if (awake.isHeld()) awake.release();
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
