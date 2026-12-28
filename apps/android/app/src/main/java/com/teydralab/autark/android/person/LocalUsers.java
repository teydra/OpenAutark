// The people who use this phone (24.12.2026), each by an id made here once, and whose each saved company is. The iPhone's PersonLocalUsers.swift
// has the same rules. A company itself stays saved as it is; this file only says whose it is. It keeps two people's companies from being mixed
// up; it is no lock, as whoever holds the open phone can choose anyone:
// - Nothing is guessed. The first user is made on the word of the person at the phone, for exactly the companies shown to them (`begin`), and a
//   company that is nobody's goes to the user they name (`confirm`). Until then there is no file, and the app works as it always did.
// - A company is known by its row, its port, this phone's device id and key in it, and its company, all together. One paired anew in the same
//   row is another one.
// - A new pairing is kept in mind for its user before it is saved (`expect`) and is theirs once it is found among the saved ones (`settle`), also
//   when the app ends in between.
// - One change is one new file, on the disk before it takes the old one's place and before anyone hears of it. A file that is gone, damaged or
//   of a newer version stays as it is and is said to be so. From the first two there is a way back (`renew`); no company is lost by any of them.
// Owns: that file, and the word beside it that there were several users, in a folder of their own outside every backup. Never: a key, a code, a
// company's name, a connection.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.UsersError.Why;
import com.teydralab.autark.android.person.UsersNow.Fit;
import java.io.File;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.UnaryOperator;

public final class LocalUsers {
    /** Its folder, beside that of My ID and never in it. */
    public static final String FOLDER = "local-users";
    static final String FILE = "users";
    /** The next state until it is whole; one that a stopped app left counts for nothing. */
    static final String NEXT = FILE + ".new";
    /** The list that could not be used, as it was before `renew`. */
    static final String KEPT = FILE + ".old";
    /** Says that there were several users. It is written before the second one, so without a list and without it there was one at most. */
    static final String SEVERAL = "several";

    /** One for each folder, for the whole app: two objects over one folder never change it at the same time. */
    private static final Map<String, Object> LOCKS = new ConcurrentHashMap<>();

    private final Disk disk;
    private final Object lock;

    public LocalUsers(File folder) { this(new FolderDisk(folder), LOCKS.computeIfAbsent(path(folder), first -> new Object())); }

    LocalUsers(Disk disk) { this(disk, disk); }

    private LocalUsers(Disk disk, Object lock) {
        this.disk = disk;
        this.lock = lock;
    }

    /** One folder has one, whichever way it is named. */
    private static String path(File folder) {
        try { return folder.getCanonicalPath(); } catch (IOException unreadableNow) { throw new UncheckedIOException(unreadableNow); }
    }

    /** Null: nobody was set up on this phone yet. Throws UsersError when the list cannot be used, UncheckedIOException when it cannot be read now. */
    public UsersNow look() {
        synchronized (lock) {
            try { return read(); } catch (IOException unreadableNow) { throw new UncheckedIOException(unreadableNow); }
        }
    }

    // ------------------------------------------------------------------ users

    /** Sets up the first user, who had this phone until now, with the companies they said are theirs. The same again changes nothing. */
    public LocalUser begin(String name, String picture, List<HeldLink> mine, HeldLinks held) {
        LocalUser first = make(name, picture);
        return change(now -> now == null ? UsersNow.begun(first).give(mine, first, held) : sameAgain(now, first, mine)).users.get(0);
    }

    /**
     * Sets up the first user again when the list is gone or damaged: with exactly the companies they said are theirs, and all others nobody's.
     * What was damaged is kept aside. One that a newer version of Autark wrote is never replaced.
     */
    public LocalUser renew(String name, String picture, List<HeldLink> mine, HeldLinks held) {
        LocalUser first = make(name, picture);
        synchronized (lock) {
            try {
                try { return sameAgain(some(read()), first, mine).users.get(0); } catch (UsersError broken) {
                    if (broken.why != Why.LOST && broken.why != Why.DAMAGED) throw broken;
                }
                UsersNow next = UsersNow.begun(first).give(mine, first, held);
                byte[] old = disk.read(FILE);
                if (old != null) disk.write(KEPT, old);
                write(next);
                return first;
            } catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
        }
    }

    /** The same tap a second time. */
    private static UsersNow sameAgain(UsersNow now, LocalUser first, List<HeldLink> mine) {
        LocalUser there = now.users.get(0);
        boolean same = now.users.size() == 1 && there.equals(new LocalUser(there.id, first.name, first.picture)) && now.has(there, mine);
        if (!same) throw new UsersError(Why.HAS_USERS);
        return now;
    }

    /** One more user, without a company; who is selected stays so. Each call makes one: after an error `look` says whether they were made. */
    public LocalUser create(String name, String picture) {
        LocalUser user = make(name, picture);
        change(now -> some(now).and(user));
        return user;
    }

    /** Another name or picture for `user`; everything that is theirs stays theirs. */
    public void rename(String name, String picture, LocalUser user) {
        LocalUser next = make(name, picture);
        change(now -> now.renamed(new LocalUser(one(now, user).id, next.name, next.picture)));
    }

    /** Who uses this phone from now on, also after a restart. No company and no device id changes with it. */
    public void select(LocalUser user) { change(now -> now.select(one(now, user))); }

    // ------------------------------------------------------------------ whose a company is

    /** Companies that the person at the phone said are `user`'s: nobody's until now, or theirs already. One that is another user's never moves. */
    public void confirm(List<HeldLink> links, LocalUser user, HeldLinks held) { change(now -> now.give(links, one(now, user), held)); }

    /**
     * Before a new pairing for `user` is saved. BLOCKED: it must not be saved, and nothing is noted. Otherwise it is noted for them, and once it is
     * saved `settle` makes it theirs. `key`: this phone's public key in it; `company` and `answered` as in UsersNow.fit.
     */
    public Fit expect(String key, String company, String answered, LocalUser user, HeldLinks held) {
        if (!Keys.isKey(key)) throw new IllegalArgumentException("a pairing has a key of this phone");
        Fit[] fit = new Fit[1];
        change(now -> {
            LocalUser theirs = one(now, user);
            fit[0] = now.fit(company, answered, theirs, held);
            return fit[0].is == Fit.Is.BLOCKED ? now : now.expecting(HeldLink.print(key), theirs);
        });
        return fit[0];
    }

    /** Gives every company that came with an expected pairing to its user. Called right after a pairing was saved, and once at each start. */
    public void settle(HeldLinks held) { change(now -> now == null ? null : now.settled(held)); }

    /** Keeps `link` as the one `user` had in front last. */
    public void keepLast(HeldLink link, LocalUser user) {
        change(now -> {
            if (!some(now).has(user, link)) throw new UsersError(Why.NOT_THEIRS);
            return now.inFront(link, user);
        });
    }

    /**
     * The company `row` was removed from this phone: it is nobody's any more. `before` and `after` are what the same saved list held right before
     * and right after it. Only what was there and is gone alone was removed; a saved list that does not open releases nothing.
     */
    public void release(String row, HeldLinks before, HeldLinks after) {
        change(now -> {
            if (now == null) return null;
            if (after.hasRow(row)) throw new UsersError(Why.STILL_THERE);
            return before.lostOnly(row, after) ? now.without(row) : now;
        });
    }

    private static LocalUser make(String name, String picture) {
        String clean = Notes.plain(name);
        if (clean == null) throw new UsersError(Why.NO_NAME);
        if (picture != null && !UsersNow.isPicture(picture)) throw new UsersError(Why.NO_PICTURE);
        return new LocalUser(UUID.randomUUID().toString(), clean, picture);
    }

    private static UsersNow some(UsersNow now) {
        if (now == null) throw new UsersError(Why.NO_USERS);
        return now;
    }

    /** `user` as the list has them. */
    private static LocalUser one(UsersNow now, LocalUser user) {
        LocalUser there = some(now).user(user.id);
        if (there == null) throw new UsersError(Why.NO_SUCH_USER);
        return there;
    }

    // ------------------------------------------------------------------ the file

    /** One change, whole or not at all. What there is after it; null: still nobody. */
    private UsersNow change(UnaryOperator<UsersNow> work) {
        synchronized (lock) {
            try {
                UsersNow before = read(), next = work.apply(before);
                if (next != null && !next.equals(before)) write(next);
                return next;
            } catch (IOException notWritten) { throw new UncheckedIOException(notWritten); }
        }
    }

    private UsersNow read() throws IOException {
        byte[] file = disk.read(FILE);
        if (file != null) return UsersNow.read(file);
        if (disk.read(SEVERAL) != null) throw new UsersError(Why.LOST);
        return null;
    }

    private void write(UsersNow next) throws IOException {
        byte[] file = next.text();
        if (!next.equals(UsersNow.read(file))) throw new IllegalStateException("users that could not be read again are not written");
        if (next.users.size() > 1 && disk.read(SEVERAL) == null) disk.write(SEVERAL, new byte[0]);
        disk.write(NEXT, file);
        disk.move(NEXT, FILE);
    }
}
