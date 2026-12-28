// The person who uses this phone, as the app's own page shows them before there is a company (28.12.2026): their name, their picture, and which
// terms they accepted here. In a My ID joined on this phone the name and the picture come from another device, any time after joining (`adopt`).
// Owns: the picture's file, the accepted terms and when the person was last changed beside the list of users, and the order in which these are
// written: the new picture first, then the list that names it, then the old picture goes. An app that ends in between shows the one before or the
// new one, whole. The time goes before a change made here and after one from another device, which then simply comes again.
// Never: whose a saved company is (LocalUsers; the user made here has none yet), My ID, a second user.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.UsersError.Why;
import com.teydralab.autark.android.relay.Crypto;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.LongSupplier;

public final class FirstUser {
    /** Its folder is that of the users. */
    public static final String FOLDER = LocalUsers.FOLDER;
    /** As the PC takes a picture (desktop runtime/rpc/handlers/my-id.ts). */
    static final int PICTURE_MOST = 48_000;
    static final String TERMS = "terms";
    static final String EDITED = "edited";
    /** A PC says this where nobody knows when the name was given (desktop runtime/person/companies/profile.ts). */
    static final long UNDATED = 1;
    private static final String PICTURE = "picture";
    /** One for each folder: the home's page and My ID's thread both change it. */
    private static final Map<String, FirstUser> HERE = new ConcurrentHashMap<>();

    public static final class Shown {
        public final String name;
        /** data:image/…; null: none. */
        public final String picture;
        private Shown(String name, String picture) { this.name = name; this.picture = picture; }
    }

    private final Disk disk;
    private final LocalUsers users;
    private final LongSupplier clock;

    public static FirstUser in(File folder) {
        return HERE.computeIfAbsent(folder.getAbsolutePath(), first -> new FirstUser(new FolderDisk(folder), new LocalUsers(folder), System::currentTimeMillis));
    }

    FirstUser(Disk disk, LocalUsers users, LongSupplier clock) { this.disk = disk; this.users = users; this.clock = clock; }

    /** Null: nobody yet, or a list that cannot be used; `begin` then says why, or sets it up again. */
    public synchronized Shown shown() {
        LocalUser user = user();
        return user == null ? null : new Shown(user.name, picture(user.picture));
    }

    /** The person says who they are. The same tap again changes nothing. Throws UsersError with a sentence for them. */
    public synchronized void begin(String name, String picture) {
        LocalUser there = user();
        if (there != null && there.name.equals(Notes.plain(name)) && Objects.equals(picture(there.picture), picture)) return;
        if (there != null) throw new UsersError(Why.HAS_USERS);
        editedNow();
        make(name, picture);
    }

    private void make(String name, String picture) {
        String word = keep(picture, null);
        HeldLinks none = new HeldLinks(Collections.emptyList());
        try { users.begin(name, word, Collections.emptyList(), none); }
        catch (UsersError broken) {
            if (broken.why != Why.LOST && broken.why != Why.DAMAGED) throw broken;
            users.renew(name, word, Collections.emptyList(), none);
        }
    }

    /** Another name or picture; null: no picture. In a My ID without a user here this is where the user begins. */
    public synchronized void rename(String name, String picture) {
        LocalUser there = user();
        if (there == null) { begin(name, picture); return; }
        editedNow();
        change(there, name, picture);
    }

    private void change(LocalUser there, String name, String picture) {
        boolean same = Objects.equals(picture(there.picture), picture);
        String word = same ? there.picture : keep(picture, there.picture);
        users.rename(name, word, there);
        if (!same && there.picture != null) try { disk.delete(there.picture); } catch (IOException later) { /* written over by the next one */ }
    }

    /**
     * The person as another device of their My ID says them: taken over when nobody is here yet or when it is the later change. `picture` is the
     * one of its digest, or null while it is not here; the name does not wait for it. True: that picture is still wanted.
     * Without a known time it only fills what is blank: two PCs with an old name or picture each would otherwise take turns here.
     */
    public synchronized boolean adopt(Profile said, String picture) {
        LocalUser there = user();
        String name = Notes.plain(said.name), old = there == null ? null : picture(there.picture);
        long mine = there == null ? 0 : edited();
        if (name == null || said.at < mine || said.at == mine && !name.equals(there.name)) return false;
        if (said.at <= UNDATED && there != null && (!name.equals(there.name) || old != null)) return false;
        boolean has = said.digest != null && old != null && said.digest.equals(Crypto.hex(Crypto.sha256(Crypto.utf8(old))));
        String next = said.digest == null ? null : has || !isPicture(picture) ? old : picture;
        if (there == null) make(name, next); else if (!name.equals(there.name) || !Objects.equals(old, next)) change(there, name, next);
        if (said.at != mine) edited(said.at);
        return said.digest != null && !has && !isPicture(picture);
    }

    /** When the person last changed their name or picture, on whichever device; 0: unknown. */
    private long edited() {
        try {
            byte[] file = disk.read(EDITED);
            return file == null ? 0 : Math.max(0, Long.parseLong(new String(file, StandardCharsets.UTF_8).trim()));
        } catch (IOException | NumberFormatException unreadable) { return 0; }
    }

    private void edited(long at) {
        try { disk.write(EDITED, Long.toString(at).getBytes(StandardCharsets.UTF_8)); }
        catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
    }

    /** Later than what it changes, also when the other device's clock is ahead. */
    private void editedNow() { edited(Math.max(clock.getAsLong(), edited() + 1)); }

    /** The version of the terms the person accepted on this phone; 0: none. */
    public synchronized int terms() {
        try {
            byte[] file = disk.read(TERMS);
            return file == null ? 0 : Math.max(0, Integer.parseInt(new String(file, StandardCharsets.UTF_8).trim()));
        } catch (IOException | NumberFormatException unreadable) { return 0; }
    }

    /** An older version than the accepted one changes nothing. */
    public synchronized void accept(int version) {
        if (version <= terms()) return;
        try { disk.write(TERMS, Integer.toString(version).getBytes(StandardCharsets.UTF_8)); }
        catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
    }

    /** Null: `step` is done. Otherwise the sentence for the person. */
    public static String tried(Runnable step) {
        try { step.run(); return null; }
        catch (UsersError no) { return no.getMessage(); }
        catch (UncheckedIOException disk) { return PersonPage.WRONG; }
    }

    private LocalUser user() {
        try {
            UsersNow now = users.look();
            return now == null ? null : now.selected;
        } catch (UsersError | UncheckedIOException unusable) { return null; }
    }

    private String picture(String word) {
        if (word == null) return null;
        try {
            byte[] file = disk.read(word);
            String data = file == null ? null : new String(file, StandardCharsets.UTF_8);
            return isPicture(data) ? data : null;
        } catch (IOException unreadable) { return null; }
    }

    /** Writes `data` beside the picture `now` and says under which word; null for none. */
    private String keep(String data, String now) {
        if (data == null) return null;
        if (!isPicture(data)) throw new UsersError(Why.NO_PICTURE);
        String word = PICTURE + ((PICTURE + "A").equals(now) ? "B" : "A");
        try { disk.write(word, data.getBytes(StandardCharsets.UTF_8)); }
        catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
        return word;
    }

    static boolean isPicture(String data) { return data != null && data.startsWith("data:image/") && data.length() <= PICTURE_MOST; }
}
