// Owns: the one live link of the current company for the whole app process (B-084, decisions 7 and 8): its connection
// (relay/PhoneConnection) behind the company's own local port (its own origin, where the app's own interface answers –
// the APK's assets/ui or a newer list fetched file by file, PhoneUi – owner 27.11.2026), the app's own calls on the page's link
// (phoneuse/UseLink over relay/PageLink – identity-sync P8: no second socket),
// the network callback pointed at it (relay/NetworkWake), and which PC the page is on and how many are linked – the page
// takes whichever PC of the company answers (owner 27.11.2026: no PC picker). A PC that refused the page (the
// page's 'refused', 16.11.2026) gives the page to the next PC of the company that has not refused in this link.
// Also where the company list and the entrance's gate secret are kept (SharedPreferences under Companies).
// Events go to MainActivity, which shows them on its screen and keeps what must last without one; the connection's state shows in the page's status
// line only (the KeepAlive notice is fixed). stop() ends the sockets on a thread of its own – Android refuses network
// writes on the main thread (16.11.2026 crash on a company switch). W (19.11.2026): wake() wakes a PC whose app is closed
// through the connection's own meeting-server link, on a thread of its own. identity-sync P5: a re-enrolment's pairing goes
// to the activity like the PC list (Events.enrolled). Never: decides a pairing's record (Companies does),
// touches the WebView, or keeps two companies' links at once.
package com.teydralab.autark.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import com.teydralab.autark.android.pair.DeviceMark;
import com.teydralab.autark.android.person.MyIdService;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.phoneuse.UseLink;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Entrance;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.NetworkWake;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.PageTexts;
import com.teydralab.autark.android.relay.PhoneConnection;
import com.teydralab.autark.android.relay.UiFiles;
import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.Map;

final class CompanyLink {
    /** What the link reports (any thread). */
    interface Events {
        void status(String company, String text, boolean connected);
        /** The page has a PC again (another one, or its own after a drop): the page hears 'resume' and refreshes its data. */
        void linked();
        /** The company's PCs changed (phoneUse.attach): the caller stores them for `company`. */
        void pcs(String company, List<PhoneConnection.Pc> pcs);
        /** identity-sync P5: a phone paired before re-enrolled (certificate, row, company, PCs): the caller stores it for `company`. */
        void enrolled(String company, PhoneConnection.Paired paired);

        /** Stanislaus 21.12.2026: a PC of `company` said this phone's person left it on all their devices: it goes here too;
         *  `heard` runs once that is sure to happen (the PC then hears it). `app`: it counts with no screen open too. */
        void left(Context app, String company, Runnable heard);
        /** A PC of the company on screen still carries the leave of another company with the same device key; `heard` as above. */
        void carried(Context app, Map<String, Object> left, Runnable heard);
    }

    final String company;
    final String origin;
    final PhoneConnection connection;
    private final UseLink use;
    /** The connection on screen, for a kept wish that shares its device key (sharing). */
    private static volatile PhoneConnection live;
    /** The user of this phone whose company that is. */
    private static volatile int liveSlot;

    private CompanyLink(String company, String origin, PhoneConnection connection, UseLink use) {
        this.company = company; this.origin = origin; this.connection = connection; this.use = use;
    }

    /** The company list on SharedPreferences ('companies'; 'pairing' holds 0.3.x's single record to move and the gate). */
    static Companies companies(Context context, SharedPreferences pairing) {
        return new Companies(store(context.getSharedPreferences("companies", Context.MODE_PRIVATE)), store(pairing));
    }

    static Companies companies(Context context) { return companies(context, context.getSharedPreferences("pairing", Context.MODE_PRIVATE)); }

    /** The kept wishes to leave a company, next to the company list (LeaveWishes). */
    static LeaveWishes wishes(Context context) { return new LeaveWishes(store(context.getSharedPreferences("companies", Context.MODE_PRIVATE))); }

    /** The pair link that waits for a newer WebView. */
    static WaitingLink waitingLink(Context context) { return new WaitingLink(store(context.getSharedPreferences("pairing", Context.MODE_PRIVATE))); }

    /** Which companies let this phone go, next to the company list (RemovedMark). */
    static RemovedMark removedMark(Context context) { return new RemovedMark(store(context.getSharedPreferences("companies", Context.MODE_PRIVATE))); }

    /** The connection on screen while it registers at the same meeting server with the same device key as `paired` (one PC let
     *  this phone into both, before 23.12.2026), else null. */
    static PhoneConnection sharing(PhoneConnection.Paired paired) {
        PhoneConnection now = live;
        return now != null && LeaveWishes.oneKey(now.paired(), paired) ? now : null;
    }

    /** What My ID may ask the PC on screen (person/Linked), for the user whose company it is; null: there is none. */
    static MyIdService.Pc pc(int slot) {
        PhoneConnection now = live;
        if (now == null || liveSlot != slot) return null;
        PageLink.Pinned line = now.pageLink().pinned();
        return new MyIdService.Pc() {
            @Override public String name() {
                String name = now.pcName();
                return name != null || now.pcs().isEmpty() ? name : now.pcs().get(0).name;
            }
            @Override public void call(String method, Map<String, Object> params, PageLink.Answer answer) { line.call(method, params, answer); }
        };
    }

    /** The local entrance's secret cookie value (one for all companies' origins), made once. */
    static String gate(SharedPreferences pairing) {
        String gate = pairing.getString("gate", "");
        if (gate.isEmpty()) { gate = Crypto.b64url(Crypto.random(24)); pairing.edit().putString("gate", gate).apply(); }
        return gate;
    }

    private static Companies.Store store(SharedPreferences prefs) {
        return new Companies.Store() {
            @Override public String get(String key) { return prefs.getString(key, null); }
            @Override public void put(String key, String value) { if (value == null) prefs.edit().remove(key).apply(); else prefs.edit().putString(key, value).apply(); }
            @Override public boolean putNow(Map<String, String> values) { // a Forget's removal: on the disk before its journal ends (B2)
                SharedPreferences.Editor edit = prefs.edit();
                for (Map.Entry<String, String> entry : values.entrySet()) {
                    if (entry.getValue() == null) edit.remove(entry.getKey()); else edit.putString(entry.getKey(), entry.getValue());
                }
                // N5: a real change, so the whole memory state is written – also on a retry after a commit that failed (DiskCommit)
                String sync = DiskCommit.next(prefs.getString(DiskCommit.KEY, null));
                if (sync == null) edit.remove(DiskCommit.KEY); else edit.putString(DiskCommit.KEY, sync);
                return edit.commit();
            }
        };
    }

    /** What waits of a company's lines without a link (relay/PageTexts); it goes with the company (MainActivity.forgetNative). */
    static File textsOf(Context context, String company) { return new File(new File(context.getFilesDir(), "texts"), Crypto.hex(Crypto.sha256(Crypto.utf8(company))).substring(0, 32)); }

    /** Starts the company's connection on its own port (an IOException when that stays taken) and its phone-use socket. */
    static CompanyLink open(Context context, String company, PhoneConnection.Paired paired, int port, String gate, Events events, int slot) throws IOException {
        Context app = context.getApplicationContext();
        PhoneConnection.Status status = new PhoneConnection.Status() {
            @Override public void changed(String text, boolean connected) { events.status(company, text, connected); }
            @Override public void log(String line) { android.util.Log.i("AutarkRelay", line); } // F25 p14: why and when a link or channel ended
        };
        PhoneConnection connection = new PhoneConnection(paired, status); // a stored or seen address directly, else the tunnel
        String mark = DeviceMark.of(app);
        PageTexts texts = new PageTexts(textsOf(app, company));
        texts.onNote(data -> AppNotices.event(app, data));
        connection.texts(texts);
        connection.onLinked(() -> {
            String used = connection.usedPc();
            for (PhoneConnection.Pc pc : connection.pcs()) if (pc.fingerprint.equals(used)) texts.rode(pc.publicKey);
            if (mark != null) connection.pageLink().tell(Json.map("t", "mark", "mark", mark)); // the PC knows this device again after a reinstall; an older one does not listen
            events.linked();
            LeaveLook.look(app, events);
            Start.linked();
        });
        connection.onEnrolled(next -> events.enrolled(company, next));
        connection.offers((Build.MANUFACTURER + " " + Build.MODEL).trim(), mark, CompanyOffers.listener(app, connection, slot));
        connection.onLeft(heard -> events.left(app, company, heard));
        connection.onOthers((left, heard) -> events.carried(app, left, heard));
        connection.guests(wishes(app).guests(paired));
        connection.onLetGo(() -> removedMark(app).set(company, connection.paired().deviceId)); // the PC closes next: that status shows it
        connection.onServed(() -> removedMark(app).clear(company));
        String origin = Entrance.originOf(port); // known before the entrance opens: everything here listens before the first channel, which may say 'removed'
        UseLink use = new UseLink(app, origin, paired.deviceId, Crypto.fromB64url(paired.seed), (pcs) -> {
            connection.updatePcs(pcs);
            events.pcs(company, connection.paired().pcs);
        }, connection.pageLink(), connection::probe, connection::usedPc); // P8: the app's calls share the page's link
        connection.onUnlisted(use::listAgain); // "Run agents on this phone" made it one more PC of the company while the link stood
        connection.onRemoved(() -> use.hearing().removed()); // the company removed this phone: its login goes
        connection.onTurnedAway((pc) -> use.hearing().turnedAway(pc)); // it was off then: the PC that gave the login ends each handshake
        connection.start(port, gate, new UiFiles(PhoneUi.store(app)));
        liveSlot = slot;
        live = connection;
        Start.linked(); // its line may have come up before
        use.start();
        NetworkWake.register(app, connection);
        return new CompanyLink(company, origin, connection, use);
    }

    /** Ends the network callback's target and the local entrance at once (its port is free for the same company opened
     *  again, e.g. after "Pair again"), the connection and phone-use socket on their own thread – nothing waits for it. */
    void stop(Context context) {
        if (live == connection) live = null;
        NetworkWake.register(context, null);
        use.depart(); // company navigation must stop offering this link before the next page or profile opens
        connection.closeEntrance();
        Thread closer = new Thread(() -> {
            try { use.stop(); connection.stop(); }
            catch (RuntimeException error) { android.util.Log.w("Autark", "link stop failed: " + error.getClass().getName()); }
        }, "autark-link-stop");
        closer.setDaemon(true);
        closer.start();
    }

    /** task_7h78g0xj (Konrad 1.12.2026): "Forget this phone" asks the device the link is on to remove this phone's row
     *  (phone.forget over the link – UseLink on PageLink, identity-sync P8; a device ends only the caller's own row, and it
     *  answers before that ends the link) on a thread of its own – network never on the main thread; `done` hears true once
     *  the device confirmed, false when it refused, was not reached or not within `ms`. The kept goodbye goes along and is
     *  over once confirmed; else LeaveJob tells it later. */
    void forgetOnPc(Context context, long ms, java.util.function.Consumer<Boolean> done) {
        LeaveWishes wishes = wishes(context);
        Thread asker = new Thread(() -> {
            boolean revoked = false;
            try { revoked = use.forgetHere(ms, wishes.gone(company)); if (revoked) wishes.told(company); }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            catch (RuntimeException error) { android.util.Log.w("Autark", "forget on the PC failed: " + error.getClass().getName()); }
            done.accept(revoked);
        }, "autark-forget");
        asker.setDaemon(true);
        asker.start();
    }

    /** Stanislaus 21.12.2026: "Delete › All my devices" asks the device the link is on to take this phone's person out of the
     *  company everywhere (phone.leave over the link) on a thread of its own; `done` hears true once a PC kept the leave,
     *  false when it refused, was not reached or not within `ms` – then the kept wish is told later (LeaveJob). */
    void leaveOnPc(long ms, java.util.function.Consumer<Boolean> done) {
        Thread asker = new Thread(() -> {
            boolean kept = false;
            try { kept = use.leaveHere(ms); }
            catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            catch (RuntimeException error) { android.util.Log.w("Autark", "leave on the PC failed: " + error.getClass().getName()); }
            done.accept(kept);
        }, "autark-leave");
        asker.setDaemon(true);
        asker.start();
    }

    /** The page's PC refused its token: the page goes to the next PC of the company that has not refused in this link. */
    void refused() { connection.refused(); }

    /** W (19.11.2026): wakes a PC of this company whose app is closed (its wake helper key) on a thread of its own –
     *  network never on the main thread; `done` hears null (woken) or the sentence why not. */
    void wake(String key, String name, java.util.function.Consumer<String> done) {
        Thread waker = new Thread(() -> {
            try { connection.wake(key, name == null ? "Your PC" : name); done.accept(null); }
            catch (IOException | RuntimeException error) { done.accept(error.getMessage() == null ? "The wake did not go through." : error.getMessage()); }
        }, "autark-wake");
        waker.setDaemon(true);
        waker.start();
    }

    /** The name of the PC the link goes to now, or null. */
    String pcName() { return connection.pcName(); }

    /** How many of the company's PCs have a channel now, and how many are paired. */
    int online() { return connection.linkedCount(); }
    int total() { return connection.pcs().size(); }

    /** Konrad #1425: when the meeting server's daily limit ends at the latest while it holds, else 0. */
    long limitUntil() { return connection.limitUntil(); }

    String connectionHint() { return connection.connectionHint(); }

    /** Floor hint 0.3.29: why a PC gave this app no channel, or null. */
    com.teydralab.autark.android.relay.PhoneFloor floor() { return connection.floor(); }
}
