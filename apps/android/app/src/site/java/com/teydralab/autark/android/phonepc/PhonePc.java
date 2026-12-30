package com.teydralab.autark.android.phonepc;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/** Routes explicit company/host IDs. Zero is the unmoved pre-multiple-host PC; no unknown ID resolves to it.
 * One pairing screen at a time; each hosted PC has its own lifecycle, Linux, keys and worker even while that screen changes. */
public final class PhonePc {
    public static final String HOST = "host";
    private static final String IDS = "hosts", LAST = "last", USER = "founderUser";
    private static final Map<Integer, HostedPc> pcs = new HashMap<>();
    private static volatile Runnable ear;
    private static HostedPc pairing;
    private PhonePc() {}

    private static SharedPreferences book(Context c) { return c.getSharedPreferences("phoneHosts", Context.MODE_PRIVATE); }
    private static Set<String> ids(Context c) { return new HashSet<>(book(c).getStringSet(IDS, Collections.emptySet())); }
    private static synchronized HostedPc pc(int id) { return pcs.computeIfAbsent(id, HostedPc::new); }
    static synchronized List<HostedPc> all(Context c) {
        List<HostedPc> out = new ArrayList<>();
        out.add(pc(0));
        for (String id : ids(c)) if (id.matches("[1-9][0-9]{0,8}")) out.add(pc(Integer.parseInt(id)));
        return out;
    }
    static synchronized HostedPc host(Context c, int id) {
        return id == 0 || (id > 0 && ids(c).contains(String.valueOf(id))) ? pc(id) : null;
    }
    /** The counter is durable before any new host is published. A torn reservation leaves a gap, never a reused ID. */
    private static synchronized HostedPc reserve(Context c, Consumer<SharedPreferences.Editor> initialize) {
        HostedPc zero = pc(0);
        int n = Hosts.next(book(c).getInt(LAST, -1), !zero.prefs(c).getAll().isEmpty() || zero.folder(c).exists());
        if (n < 0 || !book(c).edit().putInt(LAST, n).commit()) return null;
        HostedPc p = pc(n);
        if (p.folder(c).exists() || !p.prefs(c).getAll().isEmpty()) return null;
        SharedPreferences.Editor start = p.prefs(c).edit();
        initialize.accept(start);
        if (!start.commit()) return null;
        if (n > 0) {
            Set<String> ids = ids(c);
            ids.add(String.valueOf(n));
            if (!book(c).edit().putStringSet(IDS, ids).commit()) return null;
        }
        return p;
    }

    static synchronized void retire(Context c, HostedPc p) throws IOException {
        // Upgrades have no counter until the first allocation or deletion.
        if (p.id == 0 && !book(c).contains(LAST) && !book(c).edit().putInt(LAST, 0).commit())
            throw new IOException("Could not retire the original host");
        if (!p.prefs(c).edit().clear().commit()) throw new IOException("Could not clear the host");
        if (p.id == 0) return;
        Set<String> ids = ids(c);
        ids.remove(String.valueOf(p.id));
        if (!book(c).edit().putStringSet(IDS, ids).commit()) throw new IOException("Could not retire the host");
        pcs.remove(p.id);
        p.WORK.shutdown();
    }

    private static HostedPc of(Context c, String company) {
        if (company == null || company.isEmpty()) return null;
        HostedPc match = null;
        for (HostedPc p : all(c)) if (company.equals(p.prefs(c).getString(HostedPc.COMPANY, null))) {
            if (match != null) return null;
            match = p;
        }
        return match;
    }

    private static HostedPc resume(Context c, int user) {
        for (HostedPc p : all(c)) {
            SharedPreferences k = p.prefs(c);
            if (Hosts.resumable(user, k.getInt(USER, p.id == 0 ? 0 : -1), OwnStart.own(k),
                    k.contains(HostedPc.COMPANY), k.getBoolean(HostedPc.REMOVING, false))) return p;
        }
        return null;
    }
    public static String creation(Context c, int user) {
        if (user < 0 || !HostedPc.carried(c) || !HostedPc.able(c)) return null;
        HostedPc p = resume(c, user);
        if (p == null) return "New company";
        return OwnStart.here(p.prefs(c)) ? "Open company on this phone" : "Continue setup";
    }

    /** Called only after confirmation. Persist identity before publishing the slot. A torn reservation is never reused. */
    public static synchronized boolean prepare(Context c, int user, String name, String company) {
        pairing = null;
        if (user != MainActivity.selectedUser() || creation(c, user) == null) return false;
        HostedPc existing = resume(c, user);
        if (existing != null) {
            if (!company.isEmpty()) return false; // a stale New company page must not open another one
            pairing = existing;
            return true;
        }
        if (company.isEmpty() || company.length() > 80 || name.isEmpty() || name.length() > 80) return false;
        pairing = reserve(c, e -> e.putBoolean(OwnStart.OWN, true).putInt(USER, user).putString("title", company)
            .putString("founder", Json.write(Json.map("name", name, "company", company))));
        return pairing != null;
    }

    public static String offer(Context c, boolean adding) { return creation(c, MainActivity.selectedUser()); }
    public static void ask(Activity activity, Runnable yes) {
        HostedPc p = resume(activity, MainActivity.selectedUser());
        if (p != null && OwnStart.here(p.prefs(activity))) { yes.run(); return; }
        OwnStart.ask(activity, HostedPc.FETCH_MB, HostedPc.KEEP_MB, yes);
    }
    public static PhoneConnection.Pairing own(Context c, Consumer<PhoneConnection.Paired> done) {
        HostedPc p = pairing;
        if (p == null || p != resume(c, MainActivity.selectedUser())) {
            HostedPc.MAIN.post(() -> done.accept(null));
            return new PhoneConnection.Pairing();
        }
        return p.own.start(c, done);
    }
    public static void dropped(Context c) {
        HostedPc p = pairing;
        pairing = null;
        if (p != null) p.own.dropped(c);
    }
    public static void added(Context c, String id, PhoneConnection.Paired paired) {
        HostedPc p = pairing;
        pairing = null;
        if (p != null && p.prefs(c).getInt(USER, p.id == 0 ? 0 : -1) == MainActivity.selectedUser()) p.own.added(c, id, paired);
    }

    public static void listen(Runnable listener) { ear = listener; }
    public static void unlisten(Runnable listener) { if (ear == listener) ear = null; }
    static void tell() { HostedPc.MAIN.post(() -> { Runnable now = ear; if (now != null) now.run(); }); }

    public static Map<String, Object> state(Context c, String company) {
        HostedPc p = of(c, company);
        if (p == null && company == null) p = pairing; // the initial setup screen has no company ID yet
        if (p != null) return p.state(c, company);
        return HostedPc.carried(c) ? HostedPc.blank(c) : null;
    }
    public static synchronized void on(Context c, String company, String phone, String code) {
        if (company == null || company.isEmpty() || !HostedPc.carried(c) || !HostedPc.able(c)) return;
        HostedPc p = of(c, company);
        if (p == null) {
            if (!com.teydralab.autark.android.AgentsHere.allowed(c) || code == null) return;
            p = reserve(c, e -> e.putString(HostedPc.COMPANY, company).putString(HostedPc.PHONE, phone));
        }
        if (p != null) p.on(c, company, phone, code);
    }
    public static void off(Context c, String company) { HostedPc p = of(c, company); if (p != null) p.off(c); }
    public static void remove(Context c, String company) { HostedPc p = of(c, company); if (p != null && !p.isOwn(c, company)) p.remove(c); }
    public static void get(Context c, String company, String program) { HostedPc p = of(c, company); if (p != null) p.get(program); }
    public static boolean isOwn(Context c, String company) { HostedPc p = of(c, company); return p != null && p.isOwn(c, company); }
    public static void agreed(Context c, String company) { HostedPc p = of(c, company); if (p != null) p.agreed(c, company); }
    public static void forget(Context c, String company) { HostedPc p = of(c, company); if (p != null) p.forget(c, company); }
    /** An ongoing notification may be tapped again. Replace its consumed OwnIntent mark on the same PendingIntent. */
    public static String notice(Context c, int id) {
        HostedPc p = host(c, id);
        if (p == null) return null;
        PhonePcService.open(c, p);
        if (!p.visible(c)) return null;
        String company = p.prefs(c).getString(HostedPc.COMPANY, null);
        return of(c, company) == p ? company : null;
    }
    public static void view(Context c, String company) {
        HostedPc p = of(c, company);
        if (p != null && p.isOwn(c, company) && !p.prefs(c).getBoolean(HostedPc.REMOVING, false) && !p.running()) {
            p.prefs(c).edit().putBoolean(HostedPc.ON, true).apply();
            p.start(c);
        }
    }
    public static void licences(Context c) { HostedPc.licences(c); }
    public static String question(String name, int pcs) { return HostedPc.question(name, pcs); }
    public static void halt(Context c) { for (HostedPc p : all(c)) p.halt(c); }
    public static boolean wanted(Context c) { for (HostedPc p : all(c)) if (p.wanted(c)) return true; return false; }
    public static boolean lives(Context c) { for (HostedPc p : all(c)) if (p.lives(c)) return true; return false; }
    public static boolean back(Context c) {
        boolean any = false;
        for (HostedPc p : all(c)) any |= p.back(c);
        return any;
    }
    public static void opened(Context c) { for (HostedPc p : all(c)) p.opened(c); }
}
