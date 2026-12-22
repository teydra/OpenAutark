// Owns: the phone's notifications while phone use is on (3.1.216 Messages): the newest CAP in memory only – never on disk – each
// with its own key, the time it arrived and the actions it offers (label, whether it takes text, and the action itself, kept as an
// opaque handle so this class stays pure Java and a host test pins it: test/phoneuse/NoticeBufferTest.java). Autark's own
// notifications are left out, and a notification with nothing to read. There is no filter on codes: what Android shows
// (its own redaction included) is what is kept. `key` is this buffer's own id – an accessibility event carries no
// StatusBarNotification key; `at` is the arrival time in ms and rises strictly (also across clear()), so `since` never
// repeats or skips one. `locked`: it came while the phone was locked, and Android kept all or most of its words back (Notices.heard); of such
// entries without a word only the newest per app stays, so an app that posts again and again pushes no message out of the CAP.
// Which action a label means and what an action may be given are decided here (pick), so the refusals
// are the same for every messenger.
// Never: reads Android (Notices does), fires an action, or writes anything anywhere.
package com.teydralab.autark.android.phoneuse;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

final class NoticeBuffer {
    /** How many notifications are kept; the oldest goes first. */
    static final int CAP = 50;

    /** One action a notification offers: `handle` is whatever the caller needs to fire it (Notices keeps Notification.Action there). */
    static final class Action {
        final String label;
        final boolean takesText;
        final Object handle;
        Action(String label, boolean takesText, Object handle) { this.label = label; this.takesText = takesText; this.handle = handle; }
    }

    static final class Entry {
        final String key;
        final long at;
        final String app;
        final String label;
        final String title;
        final String text;
        final String big;
        final long when;
        final List<Action> actions;
        /** Android kept (part of) its words back, because the phone was locked when it came. */
        final boolean locked;
        Entry(String key, long at, String app, String label, String title, String text, String big, long when, List<Action> actions, boolean locked) {
            this.key = key; this.at = at; this.app = app; this.label = label; this.title = title; this.text = text; this.big = big; this.when = when; this.actions = actions; this.locked = locked;
        }
        boolean wordless() { return blank(title) && blank(text) && blank(big); }
    }

    /** A refusal the AI reads: `code` is phoneUse.reply's error code ('not_found', 'bad_request'). */
    static final class Refused extends Exception {
        private static final long serialVersionUID = 1L;
        final String code;
        Refused(String code, String message) { super(message); this.code = code; }
    }

    private final String own;
    private final ArrayDeque<Entry> kept = new ArrayDeque<>();
    private long last;

    /** `own`: Autark's own package, whose notifications are never kept. */
    NoticeBuffer(String own) { this.own = own; }

    /**
     * Keeps one notification and returns it, or null when it is left out (no app, Autark's own, nothing to read). `nowMs`: the
     * arrival time, raised past the last one when the clock stood still or went back.
     */
    Entry add(String app, String label, String title, String text, String big, long when, List<Action> actions, long nowMs) {
        return add(app, label, title, text, big, when, actions, nowMs, false);
    }

    /** `locked`: Android kept all or most of its words back. It is kept without a word too, for that something came is worth knowing. */
    synchronized Entry add(String app, String label, String title, String text, String big, long when, List<Action> actions, long nowMs, boolean locked) {
        if (app == null || app.isEmpty() || app.equals(own)) return null;
        boolean wordless = blank(title) && blank(text) && blank(big);
        if (wordless && !locked) return null;
        if (wordless) for (Iterator<Entry> old = kept.iterator(); old.hasNext(); ) { Entry entry = old.next(); if (entry.app.equals(app) && entry.wordless()) old.remove(); }
        long at = Math.max(nowMs, last + 1);
        last = at;
        Entry entry = new Entry("n" + at, at, app, label == null || label.isEmpty() ? app : label, nz(title), nz(text), blank(big) ? "" : big, Math.max(0, when),
                actions == null ? Collections.<Action>emptyList() : Collections.unmodifiableList(new ArrayList<>(actions)), locked);
        kept.addLast(entry);
        while (kept.size() > CAP) kept.removeFirst();
        return entry;
    }

    /** The kept notifications that arrived after `since` (ms; 0: all), oldest first. */
    synchronized List<Entry> since(long since) {
        List<Entry> out = new ArrayList<>();
        for (Entry entry : kept) if (entry.at > since) out.add(entry);
        return out;
    }

    synchronized Entry find(String key) {
        if (key == null) return null;
        for (Entry entry : kept) if (entry.key.equals(key)) return entry;
        return null;
    }

    /** Phone use went off: nothing stays. */
    synchronized void clear() { kept.clear(); }

    synchronized int size() { return kept.size(); }

    /**
     * The action `label` names on the notification `key`, after the checks every messenger gets the same: the key still there, the
     * label one of its actions (case and surrounding spaces do not matter), text only for an action that takes text and always
     * for one that does. The message of a refusal says what is true and the next step; at most ~300 characters (the PC cuts there).
     */
    static Action pick(Entry entry, String label, String text) throws Refused {
        if (entry == null) throw new Refused("not_found", "That notification is gone: the phone keeps only the newest " + CAP + " and clears them when Phone use goes off. phone.notifications lists what is there now.");
        String want = label == null ? "" : label.trim().toLowerCase(Locale.ROOT);
        Action found = null;
        for (Action action : entry.actions) {
            if (action.label.trim().toLowerCase(Locale.ROOT).equals(want)) { found = action; break; }
        }
        if (found == null) {
            throw new Refused("not_found", "This notification has no action \"" + clip(label == null ? "" : label.trim(), 60) + "\". " + (entry.actions.isEmpty() ? "It offers no actions." : "Its actions: " + labels(entry) + "."));
        }
        boolean given = text != null && !text.trim().isEmpty();
        if (given && !found.takesText) throw new Refused("bad_request", "The action \"" + clip(found.label, 60) + "\" takes no text – call it without text.");
        if (!given && found.takesText) throw new Refused("bad_request", "The action \"" + clip(found.label, 60) + "\" needs text (it is a reply): pass text.");
        return found;
    }

    /** "Reply (text), Mark as read": the actions as the AI reads them, at most 8. */
    static String labels(Entry entry) {
        StringBuilder out = new StringBuilder();
        int count = 0;
        for (Action action : entry.actions) {
            if (count == 8) { out.append(", …"); break; }
            if (count++ > 0) out.append(", ");
            out.append(clip(action.label, 40)).append(action.takesText ? " (text)" : "");
        }
        return out.toString();
    }

    private static boolean blank(String text) { return text == null || text.trim().isEmpty(); }

    private static String nz(String text) { return text == null ? "" : text; }

    private static String clip(String text, int max) { return text.length() > max ? text.substring(0, max - 1) + "…" : text; }
}
