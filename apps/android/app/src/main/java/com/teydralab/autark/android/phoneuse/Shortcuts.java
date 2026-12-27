// Owns: the phone's quick entries, read from Android without adb (owner 23.12.2026) – the `shortcuts` step's list (the
// launcher's icons, those of the PC's settings actions that open a page here, and the shortcuts apps declare in their own
// XML) and the intent of one entry for the `open` step (find: looked up again by the same rules, ShortcutRule). Android
// gives the shortcuts an app makes while it runs (a single chat) and the pinned ones only to the home screen
// (ShortcutService.hasShortcutHostPermission), so they are missing here; the declared ones stand in the app's own package,
// which is open to every app. Its target is started by Autark and not in that app's name, so only an exported one is listed.
// Only the last of a shortcut's intents counts: it is the page the person sees, the ones before it lie under it.
// Never: starts anything, takes an intent, extra or component from the PC, or sees an app Android hides from Autark
// (the manifest's <queries>).
package com.teydralab.autark.android.phoneuse;

import android.annotation.SuppressLint;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.res.Resources;
import android.content.res.TypedArray;
import android.content.res.XmlResourceParser;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.util.AttributeSet;
import android.util.Xml;
import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserException;
import com.teydralab.autark.android.phoneuse.UseService.UseError;
import com.teydralab.autark.android.relay.Json;

final class Shortcuts {
    private static final String META = "android.app.shortcuts";
    /** What Android itself starts a shortcut with (ShortcutParser). */
    private static final int AS_SHORTCUT = Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK | Intent.FLAG_ACTIVITY_TASK_ON_HOME;
    /** In the order of their numbers, as obtainAttributes wants them. */
    private static final int[] ATTRS = { android.R.attr.enabled, android.R.attr.shortcutId, android.R.attr.shortcutShortLabel, android.R.attr.shortcutLongLabel };

    private Shortcuts() {}

    /** One entry, ready to start. `sole`: the app's only icon, so the app in front already is this entry. */
    static final class Entry {
        final Intent intent;
        final String pkg, label;
        final boolean sole;
        private Entry(Intent intent, String pkg, String label, boolean sole) { this.intent = intent; this.pkg = pkg; this.label = label; this.sole = sole; }
    }

    /** {apps, settings, shortcuts}; `cut` when reading every app's shortcuts took too long and the rest is missing. */
    static Map<String, Object> list(Context context, Object wanted) throws UseError {
        List<String> actions = ShortcutRule.actions(wanted);
        if (actions == null) throw new UseError("bad_request", "shortcuts needs actions: a list of up to " + ShortcutRule.ACTIONS + " Android settings actions.");
        long until = SystemClock.elapsedRealtime() + ShortcutRule.LIST_MS;
        PackageManager pm = context.getPackageManager();
        List<ResolveInfo> icons = icons(pm, null);
        List<Object> apps = new ArrayList<>(), settings = new ArrayList<>(), shortcuts = new ArrayList<>();
        for (ResolveInfo icon : icons) {
            UseService.notLate();
            apps.add(Json.map("package", icon.activityInfo.packageName, "activity", icon.activityInfo.name, "label", text(icon.loadLabel(pm))));
        }
        String settingsApp = settingsApp(pm);
        Uri some = Uri.fromParts("package", context.getPackageName(), null);
        for (String action : actions) {
            UseService.notLate();
            ActivityInfo alone = page(context, action, null, settingsApp), about = page(context, action, some, settingsApp);
            ActivityInfo page = alone != null ? alone : about;
            if (page == null) continue;
            Map<String, Object> row = Json.map("action", action, "package", page.packageName, "activity", page.name, "label", text(page.loadLabel(pm)));
            String app = ShortcutRule.app(action, alone != null, about != null);
            if (app != null) row.put("app", app);
            settings.add(row);
        }
        Map<String, Object> out = Json.map("apps", apps, "settings", settings, "shortcuts", shortcuts);
        Map<String, Map<String, Declared>> seen = new LinkedHashMap<>();
        for (ResolveInfo icon : icons) {
            UseService.notLate();
            if (SystemClock.elapsedRealtime() > until) { out.put("cut", true); break; }
            declared(pm, icon.activityInfo, seen.computeIfAbsent(icon.activityInfo.packageName, (pkg) -> new LinkedHashMap<>()));
        }
        for (Map.Entry<String, Map<String, Declared>> app : seen.entrySet()) {
            for (Map.Entry<String, Declared> one : app.getValue().entrySet()) {
                Map<String, Object> row = Json.map("package", app.getKey(), "id", one.getKey(), "label", one.getValue().label);
                String uri = ShortcutRule.words(one.getValue().intent.toUri(Intent.URI_INTENT_SCHEME)); // for the PC's own start on a second screen (adb)
                if (uri.length() <= ShortcutRule.INTENT) row.put("intent", uri);
                shortcuts.add(row);
            }
        }
        return out;
    }

    /** The entry `wanted` names, by the same rules as the list: whatever the list would not hold is refused here too. */
    static Entry find(Context context, Object wanted) throws UseError {
        Map<?, ?> named = wanted instanceof Map ? (Map<?, ?>) wanted : Map.of();
        String kind = word(named, "kind"), pkg = word(named, "package");
        if (!pkg.isEmpty() && !ShortcutRule.name(pkg)) throw new UseError("bad_request", "The entry's package is no package name.");
        PackageManager pm = context.getPackageManager();
        if ("app".equals(kind) && !pkg.isEmpty()) return icon(pm, pkg, word(named, "activity"));
        if ("settings".equals(kind)) return settings(context, pm, word(named, "action"), pkg);
        if ("shortcut".equals(kind) && !pkg.isEmpty()) return shortcut(context, pm, pkg, word(named, "id"));
        throw new UseError("bad_request", "Give a shortcut as phone.shortcuts lists it: kind app with package and activity, kind settings with action, or kind shortcut with package and id.");
    }

    /** The package an entry opens, or null: for the PC's question before an open (UseService.readState). */
    static String target(Context context, Object wanted) {
        try { return find(context, wanted).pkg; } catch (UseError refused) { return null; }
    }

    private static Entry icon(PackageManager pm, String pkg, String activity) throws UseError {
        List<ResolveInfo> icons = icons(pm, pkg);
        for (ResolveInfo icon : icons) {
            if (!icon.activityInfo.name.equals(activity)) continue;
            Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setClassName(pkg, activity);
            return new Entry(intent, pkg, text(icon.loadLabel(pm)), icons.size() == 1);
        }
        throw new UseError("not_found", "No icon of this phone opens " + pkg + (activity.isEmpty() ? "" : " / " + activity) + "; phone.shortcuts lists its apps.");
    }

    private static Entry settings(Context context, PackageManager pm, String action, String about) throws UseError {
        String settingsApp = settingsApp(pm), extra = ShortcutRule.extra(action);
        ActivityInfo alone = page(context, action, null, settingsApp);
        ActivityInfo with = page(context, action, Uri.fromParts("package", about.isEmpty() ? context.getPackageName() : about, null), settingsApp);
        if (alone == null && with == null) {
            boolean kept = kept(pm, action);
            throw new UseError(kept ? "unavailable" : "not_found", ShortcutRule.none(action, kept));
        }
        String misses = ShortcutRule.misses(ShortcutRule.app(action, alone != null, with != null), !about.isEmpty());
        if (misses != null) throw new UseError("bad_request", misses);
        // A page the person left deep inside Settings must not come back in its place: it starts afresh.
        Intent intent = new Intent(action).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK);
        ActivityInfo page = alone;
        if (!about.isEmpty()) {
            try { pm.getApplicationInfo(about, 0); }
            catch (PackageManager.NameNotFoundException gone) { throw new UseError("not_found", about + " is not on this phone, or Android does not show it to Autark because it has no icon."); }
            if (extra != null) intent.putExtra(extra, about);
            else { intent.setData(Uri.fromParts("package", about, null)); page = with; }
        }
        if (page == null) page = with; // only an extra's page that asks for the address too
        intent.setClassName(page.packageName, page.name); // the one just checked, whoever else answers this action
        return new Entry(intent, page.packageName, text(page.loadLabel(pm)), false);
    }

    private static Entry shortcut(Context context, PackageManager pm, String pkg, String id) throws UseError {
        Map<String, Declared> found = new LinkedHashMap<>();
        for (ResolveInfo icon : icons(pm, pkg)) declared(pm, icon.activityInfo, found);
        Declared one = found.get(id);
        if (one == null) throw new UseError("not_found", pkg + " offers no shortcut of that id that Autark may open; phone.shortcuts lists the ones it has.");
        // Autark's own page stays as it is – a call may run on it; it takes the shortcut as a new intent (MainActivity, singleTask).
        one.intent.setFlags(pkg.equals(context.getPackageName()) ? Intent.FLAG_ACTIVITY_NEW_TASK : AS_SHORTCUT);
        return new Entry(one.intent, one.intent.getComponent().getPackageName(), one.label, false);
    }

    // ------------------------------------------------------------------ what Android says

    private static List<ResolveInfo> icons(PackageManager pm, String pkg) {
        List<ResolveInfo> out = new ArrayList<>();
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(pkg);
        for (ResolveInfo info : pm.queryIntentActivities(launcher, PackageManager.GET_META_DATA)) {
            if (info.activityInfo != null && info.activityInfo.exported) out.add(info);
        }
        return out;
    }

    /** The phone's own settings app, whatever its maker calls it. */
    private static String settingsApp(PackageManager pm) {
        ResolveInfo info = pm.resolveActivity(new Intent(android.provider.Settings.ACTION_SETTINGS), PackageManager.MATCH_DEFAULT_ONLY);
        return info == null || info.activityInfo == null || !system(info.activityInfo) ? null : info.activityInfo.packageName;
    }

    /** The first activity that may open as the page of `action` (about the app at the address `about`), or null. */
    private static ActivityInfo page(Context context, String action, Uri about, String settingsApp) {
        if (!ShortcutRule.name(action)) return null;
        for (ResolveInfo info : context.getPackageManager().queryIntentActivities(new Intent(action).setData(about), PackageManager.MATCH_DEFAULT_ONLY)) {
            if (info.activityInfo != null && ShortcutRule.page(action, settingsApp, target(context, info.activityInfo))) return info.activityInfo;
        }
        return null;
    }

    /** A system app has a page for `action` that Android starts for no ordinary app: not exported, or behind a permission. */
    private static boolean kept(PackageManager pm, String action) {
        if (!ShortcutRule.name(action)) return false;
        for (ResolveInfo info : pm.queryIntentActivities(new Intent(action), PackageManager.MATCH_DEFAULT_ONLY)) {
            if (info.activityInfo != null && system(info.activityInfo) && (!info.activityInfo.exported || info.activityInfo.permission != null)) return true;
        }
        return false;
    }

    private static boolean system(ActivityInfo info) { return (info.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) != 0; }

    private static ShortcutRule.Target target(Context context, ActivityInfo info) {
        boolean held = info.permission != null && context.checkSelfPermission(info.permission) == PackageManager.PERMISSION_GRANTED;
        return new ShortcutRule.Target(info.packageName, system(info), info.exported, info.isEnabled(), info.permission, held);
    }

    /** One shortcut an app declares: its intent names the activity that was checked. */
    private static final class Declared {
        final String label;
        final Intent intent;
        Declared(String label, Intent intent) { this.label = label; this.intent = intent; }
    }

    /** Adds the shortcuts this icon's app declares and Autark may start, each id once (the first one, as Android does). */
    @SuppressLint("ResourceType") // ATTRS are Android's own attributes, read by their place in that list, as Android itself reads this file
    private static void declared(PackageManager pm, ActivityInfo icon, Map<String, Declared> out) {
        if (icon.metaData == null || !icon.metaData.containsKey(META)) return;
        try (XmlResourceParser xml = icon.loadXmlMetaData(pm, META)) {
            if (xml == null) return;
            Resources words = pm.getResourcesForApplication(icon.applicationInfo);
            AttributeSet attrs = Xml.asAttributeSet(xml);
            String id = null, label = null;
            Intent last = null;
            for (int type = xml.next(); type != XmlPullParser.END_DOCUMENT; type = xml.next()) {
                int depth = xml.getDepth();
                if (type == XmlPullParser.START_TAG && depth == 2) {
                    id = null; label = null; last = null;
                    if (!"shortcut".equals(xml.getName())) continue;
                    TypedArray values = words.obtainAttributes(attrs, ATTRS);
                    try {
                        if (!values.getBoolean(0, true)) continue;
                        id = values.getString(1);
                        label = text(values.getText(2));
                        if (label.isEmpty()) label = text(values.getText(3));
                    } finally { values.recycle(); }
                } else if (type == XmlPullParser.START_TAG && depth == 3 && id != null && "intent".equals(xml.getName())) {
                    last = Intent.parseIntent(words, xml, attrs);
                    if (last.getAction() == null) id = null; // Android drops such a shortcut too
                } else if (type == XmlPullParser.END_TAG && depth == 2 && id != null && last != null && !label.isEmpty() && !out.containsKey(id)) {
                    ActivityInfo target = target(pm, last);
                    // Rights Autark holds are not lent to another app's shortcut (ShortcutRule.shortcut): `held` stays out.
                    boolean carries = last.getData() != null || last.getType() != null || last.getExtras() != null || last.getClipData() != null
                            || Build.VERSION.SDK_INT >= 29 && last.getIdentifier() != null;
                    if (target != null && ShortcutRule.shortcut(last.getAction(), icon.packageName, new ShortcutRule.Target(target.packageName, system(target), target.exported, target.isEnabled(), target.permission, false), carries)) {
                        out.put(id, new Declared(label, last.setClassName(target.packageName, target.name)));
                    }
                }
            }
        } catch (IOException | XmlPullParserException | PackageManager.NameNotFoundException | RuntimeException unreadable) {
            // This app's list is broken or just being updated: the others count.
        }
    }

    /** The activity an app's own intent leads to, or null: gone, off, or hidden from Autark. */
    private static ActivityInfo target(PackageManager pm, Intent intent) {
        ComponentName named = intent.getComponent();
        if (named == null) {
            ResolveInfo info = pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY);
            return info == null ? null : info.activityInfo;
        }
        try { return pm.getActivityInfo(named, 0); } catch (PackageManager.NameNotFoundException gone) { return null; }
    }

    private static String word(Map<?, ?> map, String key) { return map.get(key) instanceof String ? ((String) map.get(key)).trim() : ""; }

    private static String text(CharSequence words) { return words == null ? "" : words.toString().trim(); }
}
