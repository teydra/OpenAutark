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
import com.teydralab.autark.android.OwnIntent;
import com.teydralab.autark.android.PhoneRoutes;
import java.net.Inet4Address;
import java.util.TreeSet;

/**
 * Keeps the phone's PC running while Autark is not on the screen: a foreground service, because Android ends an app's child
 * processes soon after the app itself is no longer in front. It is there exactly as long as any PcRun is.
 * Owns: the notice with its Stop, the one that stays when it stopped for good, the wake lock – held while the Linux is set up or an
 * agent works, not all day –, the alarm for the next due work (DueAlarm), and telling the run about another network. When Android ends the app's process it begins this service
 * again, without an Intent (START_STICKY). Never: decides by itself whether it may run then (PhonePc.returns does), or is reachable for another app.
 */
public final class PhonePcService extends Service {
    private static final String CHANNEL = "phonepc", STOP = "stop";
    private static final int NOTICE = 7301, FAILED = 7303;

    private final java.util.Map<Integer, Watch> active = new java.util.concurrent.ConcurrentHashMap<>();
    private ConnectivityManager.NetworkCallback network;


    @Override public void onCreate() {
        super.onCreate();
        channel(this);
        network = new ConnectivityManager.NetworkCallback() {
            private Network on; private String at, names, all;
            @Override public void onLinkPropertiesChanged(Network now, LinkProperties links) { // called for every small change of the same network
                String before = at, asked = links.getDnsServers() + " " + addresses(links, true), every = addresses(links, false);
                boolean other = !now.equals(on) || !asked.equals(names), some = !every.equals(all);
                on = now; at = links.getInterfaceName(); names = asked; all = every;
                if (other) broadcast(p -> p.network(before));
                else if (some) broadcast(p -> p.nets(null)); // IPv6 only: such addresses come and go by themselves, and no connection has to be made anew
            }
            @Override public void onLost(Network gone) { on = null; broadcast(p -> p.nets(at)); }
        };
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(network);
    }

    private void broadcast(java.util.function.Consumer<HostedPc> event) {
        for (Watch w : active.values()) event.accept(w.pc);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        java.util.List<HostedPc> starts = new java.util.ArrayList<>();
        if (intent == null) {
            for (HostedPc p : PhonePc.all(this)) if (!active.containsKey(p.id) && p.returns(this)) starts.add(p);
        } else {
            HostedPc pc = PhonePc.host(this, intent.getIntExtra(PhonePc.HOST, -1));
            if (pc != null) {
                if (STOP.equals(intent.getAction())) {
                    Watch w = active.get(pc.id);
                    if (w != null && w.token.equals(intent.getStringExtra("run"))) pc.off(this);
                } else if (pc.may(this) && pc.prefs(this).getBoolean(HostedPc.ON, false) && !pc.prefs(this).getBoolean(HostedPc.REMOVING, false)) starts.add(pc);
            }
        }
        if (!starts.isEmpty() && active.isEmpty()) {
            Notification group = AppNotices.branded(new Notification.Builder(this, CHANNEL))
                .setContentTitle("Autark on this phone").setContentText("Company runtimes are active").setOngoing(true)
                .setContentIntent(open(this)).build();
            try {
                if (Build.VERSION.SDK_INT >= 34) startForeground(NOTICE, group, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
                else startForeground(NOTICE, group);
            } catch (RuntimeException refused) {
                for (HostedPc pc : starts) {
                    if (pc.own.opening()) pc.own.refused(); else refused(this, pc);
                    DueAlarm.letGo(pc.id);
                }
                stopSelf(startId);
                return START_NOT_STICKY;
            }
        }
        for (HostedPc pc : starts) {
            if (active.containsKey(pc.id) && pc.running()) continue;
            forget(this, pc);
            Watch w = new Watch(pc);
            active.put(pc.id, w);
            pc.begin(this, w, w::ended);
        }
        if (!active.isEmpty()) return START_STICKY;
        stopSelf(startId);
        return START_NOT_STICKY;
    }

    /** Its addresses with their prefix, in one order: their flags change by themselves and say nothing here. */
    private static String addresses(LinkProperties links, boolean four) {
        TreeSet<String> found = new TreeSet<>();
        for (LinkAddress one : links.getLinkAddresses()) if (!four || one.getAddress() instanceof Inet4Address) found.add(one.toString());
        return found.toString();
    }

    /** Null: the notice goes, or stays as it is. */
    private static String words(PcRun.Status status) {
        switch (status.state) {
            case SETUP: return "Setting up its Linux" + (status.total > 0 ? " – " + HostedPc.percent(status) + " %" : "");
            case STARTING: return "Starting";
            case JOINING: return "Joining your company";
            case ON: return "On – agents can work here";
            case AGAIN: return status.why == PcRun.Why.OFFLINE ? "Waiting for a connection" : "Stopped – starting again shortly";
            default: return null;
        }
    }


    static String title(Context c, HostedPc pc) {
        String name = pc.prefs(c).getString("title", null);
        if (name == null && pc.id == 0) return "Agents on this phone";
        return (name == null ? "Autark" : name) + " · PC " + (pc.id + 1);
    }
    private static String tag(HostedPc pc) { return "phonepc:" + pc.id; }

    private static Notification stopped(Context context, HostedPc pc, String why) {
        return AppNotices.branded(new Notification.Builder(context, CHANNEL)).setContentTitle(title(context, pc)).setContentText(why)
            .setStyle(new Notification.BigTextStyle().bigText(why)).setContentIntent(open(context, pc)).setAutoCancel(true).build();
    }
    static void held(Context c, HostedPc pc) { stays(c, pc, "Stopped – it ended several times. Open Autark to start it again."); }
    static void refused(Context c, HostedPc pc) { stays(c, pc, "Android did not let it start by itself. Open Autark to start it again."); }
    private static void stays(Context c, HostedPc pc, String why) {
        channel(c);
        c.getSystemService(NotificationManager.class).notify(tag(pc), FAILED, stopped(c, pc, why));
    }
    static void forget(Context c, HostedPc pc) { c.getSystemService(NotificationManager.class).cancel(tag(pc), FAILED); }
    private static void channel(Context context) {
        context.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(CHANNEL, "Agents on this phone", NotificationManager.IMPORTANCE_LOW));
    }
    private static PendingIntent open(Context context) { return PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }


    /** Separate from the service summary and from every other host, even for the original PC (request 0).
     *  Keep the host, not a company id: the first notification can predate the completed pairing. */
    static PendingIntent open(Context context, HostedPc pc) {
        Intent tap = new Intent(context, MainActivity.class).setAction(PhoneRoutes.OPEN_HOST)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(PhonePc.HOST, pc.id);
        return PendingIntent.getActivity(context, pc.id, OwnIntent.mark(context, tap),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private final class Watch implements PcRun.Watcher {
        final HostedPc pc;
        final String token = java.util.UUID.randomUUID().toString();
        final PowerManager.WakeLock awake;
        String said;
        Watch(HostedPc pc) {
            this.pc = pc;
            awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "autark:phonepc:" + pc.id);
            awake.setReferenceCounted(false);
        }
        boolean current() { return active.get(pc.id) == this; }
        void ended() {
            awake(false);
            if (!active.remove(pc.id, this)) return;
            getSystemService(NotificationManager.class).cancel(tag(pc), NOTICE);
            DueAlarm.set(PhonePcService.this, pc.id, 0);
            DueAlarm.letGo(pc.id);
            PcRun.Status status = pc.last();
            if (status.state == PcRun.State.FAILED)
                stays(PhonePcService.this, pc, OwnStart.own(pc.prefs(PhonePcService.this)) ? OwnWords.failure(status) : "Stopped – Settings › Devices says why");
            if (active.isEmpty()) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf(); }
        }
        @Override public void changed(PcRun.Status status) {
            if (!current()) return;
            pc.say(status);
            String text = words(status);
            if (text == null || text.equals(said)) return;
            said = text;
            HostedPc.MAIN.post(() -> {
                if (!current()) return;
                Context c = PhonePcService.this;
                Intent intent = pc.intent(c).setAction(STOP).setData(android.net.Uri.parse("autark-host:" + token)).putExtra("run", token);
                PendingIntent stop = PendingIntent.getService(c, pc.id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification notice = AppNotices.branded(new Notification.Builder(c, CHANNEL)).setContentTitle(title(c, pc)).setContentText(text)
                    .setContentIntent(open(c, pc)).setOngoing(true).setOnlyAlertOnce(true)
                    .addAction(new Notification.Action.Builder(null, "Stop", stop).build()).build();
                getSystemService(NotificationManager.class).notify(tag(pc), NOTICE, notice);
            });
        }
        @SuppressLint("WakelockTimeout")
        @Override public synchronized void awake(boolean on) { if (on && current()) awake.acquire(); else if (awake.isHeld()) awake.release(); }
        @Override public void joined() { if (current()) pc.joined(PhonePcService.this); }
        @Override public void grant(String line) { if (current()) pc.own.grant(PhonePcService.this, line); }
        /** Its own company is opened at that port. In a company that lives on other PCs the page stays with them, and what works on
         *  this phone's screen (Moonwalk) runs in here. */
        @Override public void peer(int port, String fp) {
            if (OwnStart.own(pc.prefs(PhonePcService.this))) { if (current()) pc.own.peer(port); }
            else if (port == 0) com.teydralab.autark.android.relay.OnThisPhone.notBeside(fp);
            else if (current()) com.teydralab.autark.android.relay.OnThisPhone.beside(fp, port);
        }
        @Override public void due(long at) { if (current()) DueAlarm.set(PhonePcService.this, pc.id, at); }
        @Override public void program(PcRun.Program now) { if (current()) pc.program(now); }
        @Override public void log(String line, Throwable why) { Log.w("PhonePc", line, why); }
    }

    @Override public void onDestroy() {
        getSystemService(ConnectivityManager.class).unregisterNetworkCallback(network);
        for (Watch w : active.values()) {
            active.remove(w.pc.id);
            w.pc.pause();
            DueAlarm.letGo(w.pc.id);
            w.awake(false);
            getSystemService(NotificationManager.class).cancel(tag(w.pc), NOTICE);
        }
        super.onDestroy();
    }
    @Override public IBinder onBind(Intent intent) { return null; }
}
