// Speaks for this phone as a device of a person (My ID, 24.12.2026), as the desktop's runtime/person/speaker.ts. Every step reads the
// record, decides by the shared rules (DeviceList, Taking) and writes; what rests on it is returned only then, so nobody ever holds a
// signature that this phone does not remember. All steps run one after another; they use the disk and check signatures, so none belongs
// on the main thread.
// Owns: those steps, and what is signed with the person's key. Never: a connection, the page, or a yes without the person's own press;
// who calls this has asked them. No key, digit or name goes into a log.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.person.PersonRecord.Change;
import com.teydralab.autark.android.person.Snapshot.Kept;
import com.teydralab.autark.android.person.Snapshot.Seen;
import com.teydralab.autark.android.relay.Json;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Predicate;

public final class Speaker {
    static final class Deps {
        private final PersonRecord record;
        private final Seal seal;
        private final LongSupplier clock;
        private final Chance chance;
        Deps(PersonRecord record, Seal seal, LongSupplier clock, Chance chance) { this.record = record; this.seal = seal; this.clock = clock; this.chance = chance; }
    }

    /** The key this phone is in with, or the one it joins with. */
    public enum As { NOW, NEXT }

    private static final byte[] ENTRY = "wf-person-".getBytes(java.nio.charset.StandardCharsets.US_ASCII);

    private final Deps deps;
    private Own now;
    private Own next;
    /** There is a key and it did not open: the person said that it may be replaced (PersonStore.speak). */
    private boolean silent;
    private boolean released;
    private long looks;
    private final Verify verify = (key, text, sig) -> { looked(); return Signatures.fits(key, text, sig); };

    Speaker(Deps deps, Own now, Own next, boolean silent) { this.deps = deps; this.now = now; this.next = next; this.silent = silent; }

    private void looked() { looks++; }

    /** Lets another part of the app speak. Nothing works here afterwards. */
    public synchronized void release() { released = true; now = null; next = null; silent = true; }

    synchronized boolean isReleased() { return released; }
    /** The key this phone has in its list does not open: it signs nothing with it. */
    synchronized boolean isSilent() { return silent; }

    // ------------------------------------------------------------------ beginning and joining

    /**
     * A new My ID with this phone as its first device. Not while it is in another: it leaves that one first. `another`: the number of the
     * one just begun belongs to somebody else, so a new one takes its place while no other device was ever in it.
     */
    public synchronized void begin(boolean another) {
        Own.Made made = Own.made(deps.seal, deps.chance);
        Own person = Own.fleeting(deps.chance); // its private half is gone when this method ends
        String root = person.key;
        String key = made.own.key;
        Entry open = Entry.ok(Json.map("t", "open", "root", root, "key", key,
                "yes", person.sign(Entry.openText(root, key)), "sig", made.own.sign(Entry.firstText(root, key))), verify);
        change((here, write) -> {
            free(here, another);
            write.now(made.row.in(root));
            write.next(null);
            write.keep(DeviceList.begun(open), today(entry -> false));
            return null;
        });
        now = made.own;
        next = null;
        silent = false;
    }

    /** The person's word that a lost or damaged record is to be put aside. The other devices still list this one's old key. */
    public synchronized void startOver() {
        held();
        RecordError.Unusable why = deps.record.look().why;
        if (why != RecordError.Unusable.LOST && why != RecordError.Unusable.DAMAGED) throw PersonError.refuse("The list of your devices on this phone is fine.");
        deps.record.putAside(String.valueOf(deps.clock.getAsLong()));
        now = null;
        next = null;
        silent = false;
    }

    /** A new key to join with; its public half. Each try needs a new one, because a key comes into a list once and never again. */
    public synchronized String newKey() {
        Own.Made made = Own.made(deps.seal, deps.chance);
        change((here, write) -> { write.next(made.row); return null; });
        next = made.own;
        return next.key;
    }

    /** `sig`: the new key's word; else why it gives none. */
    public static final class JoinWord {
        public final String sig;
        public final Taking.NoJoin why;
        private JoinWord(String sig, Taking.NoJoin why) { this.sig = sig; this.why = why; }
    }

    /**
     * The new key's word that it comes into the My ID `root` through the device `by`. The same question gets the same answer; another one
     * needs a new key. `why`: by what this phone still holds of that My ID, `joined` would say so afterwards; so it gives no word, and the
     * other device lets in no key that nobody will use.
     */
    public synchronized JoinWord joinBy(String root, String by, String join) {
        if (!Keys.isKey(root) || !Keys.isKey(by) || !Entry.isJoin(join) || root.equals(by)) throw new PersonError("bad_request", "The other device sent something unreadable.");
        Taking.NoJoin why = change((here, write) -> {
            free(here, false);
            Kept held = here.lists.get(root);
            Taking.NoJoin no = held == null ? null : Taking.cannotJoin(held.list, by);
            if (no != null) return no;
            KeyRow row = keyToJoin(here);
            if (row.key.equals(root) || row.key.equals(by)) throw PersonError.refuse("There is no key to join with.");
            if (row.root == null) write.next(row.onTheWay(root, by, join));
            else if (!row.root.equals(root) || !row.by.equals(by) || !row.join.equals(join)) throw PersonError.refuse("This key is already on its way to another device.");
            return null;
        });
        return new JoinWord(why == null ? next.sign(Entry.joinText(root, by, next.key, join)) : null, why);
    }

    public enum Joined { IN, REFUSED, REMOVED, FINISHED }

    /**
     * The key of the My ID this phone is in opened again after the new one gave its word, and this list holds: `leave` comes before
     * `joined`. While it is false, nothing is to be left.
     */
    public synchronized boolean leavesFor(Object given, List<?> told) {
        Snapshot here = read();
        return !silent && Look.of(here).is == Look.Is.IN && listFor(here, given, told).list != null;
    }

    /** The list this phone would stand in with its new key; without one `why`, and without that too it is no list with both in it. */
    private Taking.Joining listFor(Snapshot here, Object given, List<?> told) {
        KeyRow row = keyToJoin(here);
        if (row.root == null) throw PersonError.refuse("There is no key to join with.");
        DeviceList first = Taking.firstList(given, row.root, row.key, row.by, verify);
        Kept held = here.lists.get(row.root);
        return first == null ? Taking.Joining.NONE : Taking.joinList(first, row.key, row.by, held == null ? null : held.list, told, verify);
    }

    /**
     * The list that `by` sent after it let the new key in. `told`: what other devices answered when asked for removals. IN: from now on
     * this phone is in, and its old key is gone. REFUSED: that is no list with both in it. REMOVED: one of the two is out by a removal.
     * FINISHED: that My ID takes nobody any more. Nothing changes unless it is IN.
     */
    public synchronized Joined joined(Object given, List<?> told) {
        Joined answer = change((here, write) -> {
            Taking.Joining joining = listFor(here, given, told);
            if (joining.why != null) return joining.why == Taking.NoJoin.REMOVED ? Joined.REMOVED : Joined.FINISHED;
            if (joining.list == null) return Joined.REFUSED;
            free(here, false); // a list that does not hold is refused before that: nothing is left for it
            KeyRow row = here.next;
            write.now(row.in(row.root));
            write.next(null);
            write.keep(joining.list, today(entry -> !(entry.kind == Entry.Kind.ADD && entry.key.equals(row.key))));
            return Joined.IN;
        });
        if (answer != Joined.IN) return answer;
        now = next;
        next = null;
        silent = false;
        return answer;
    }

    /** The key made for a join, when it is the one this process opened. */
    private KeyRow keyToJoin(Snapshot here) {
        if (next == null || here.next == null || !here.next.key.equals(next.key)) throw PersonError.refuse("There is no key to join with.");
        return here.next;
    }

    // ------------------------------------------------------------------ what the person presses

    /** `entry`, or why not; without both the word of the new device does not hold. */
    public static final class LetIn {
        public final Entry entry;
        public final Taking.NoRoom why;
        private LetIn(Entry entry, Taking.NoRoom why) { this.entry = entry; this.why = why; }
    }

    /** Lets the device `key` in; `sig` is its word (joinBy there). */
    public synchronized LetIn letIn(String key, String join, String sig) {
        return asMe((list, me, keep) -> {
            Taking.NoRoom why = Taking.cannotLetIn(list, me.key, key);
            if (why != null || !Keys.isKey(key) || !Entry.isJoin(join)) return new LetIn(null, why);
            String root = rootOf(list);
            Entry entry = Entry.ok(Json.map("t", "add", "root", root, "by", me.key, "key", key, "join", join, "yes", me.sign(Entry.addText(root, me.key, key, join)), "sig", sig), verify);
            if (entry != null) keep.accept(list.joined(Arrays.asList(entry)));
            return new LetIn(entry, null);
        });
    }

    /** CHANGED: others would fall by now, so the person has to be asked again. FULL: this phone signed as many removals as one may. */
    public enum NotRemoved { CHANGED, NOTHING, FULL }

    /** Exactly one of the two. */
    public static final class Removed {
        public final Entry entry;
        public final NotRemoved why;
        private Removed(Entry entry, NotRemoved why) { this.entry = entry; this.why = why; }
    }

    /** Removes `target`. `asked`: the devices the person was shown as falling with it (Taking.fallsWith); `mine`: those of them that stay. */
    public synchronized Removed remove(String target, List<String> mine, List<String> asked) {
        return asMe((list, me, keep) -> {
            Set<String> falls = new HashSet<>();
            for (Taking.Falls one : Taking.fallsWith(list, me.key, target)) falls.add(one.key);
            if (!falls.equals(new HashSet<>(asked))) return new Removed(null, NotRemoved.CHANGED);
            Taking.Removal what = Taking.removalOf(list, me.key, target, mine);
            if (what == null || what.full) return new Removed(null, what == null ? NotRemoved.NOTHING : NotRemoved.FULL);
            String root = rootOf(list);
            Entry entry = Entry.ok(Json.map("t", "remove", "root", root, "by", me.key, "out", what.out, "stay", what.stay,
                    "sig", me.sign(Entry.removeText(root, me.key, what.out, what.stay))), verify);
            keep.accept(list.joined(Arrays.asList(entry)));
            return new Removed(entry, null);
        });
    }

    /** This phone goes. Its key stays until a new one replaces it, so that it can still say so to the others (`give`). */
    public synchronized Entry leave() {
        return asMe((list, me, keep) -> {
            if (!isIn(list, me.key)) throw PersonError.refuse("This device is in no My ID.");
            String root = rootOf(list);
            Entry entry = Entry.ok(Json.map("t", "leave", "root", root, "by", me.key, "sig", me.sign(Entry.leaveText(root, me.key))), verify);
            keep.accept(list.joined(Arrays.asList(entry)));
            return entry;
        });
    }

    // ------------------------------------------------------------------ with another device; the connection has proved its key

    /** How many signatures were checked so far. Each takes milliseconds. */
    public synchronized long looks() { return looks; }

    /**
     * What came of another device's entries. `news`: how many were new here. `stopped`: too many signatures in it did not hold, so the rest
     * was not looked at; what held is kept all the same. `useless`: how many signatures were checked that brought nothing.
     */
    public static final class Took {
        public final int news;
        public final int refused;
        public final boolean newer;
        public final boolean stopped;
        public final long useless;
        private Took(int news, int refused, boolean newer, boolean stopped, long useless) { this.news = news; this.refused = refused; this.newer = newer; this.stopped = stopped; this.useless = useless; }
    }

    /** Takes the list of the device `from`; null: nothing is taken from that one. */
    public synchronized Took take(String from, Object given) {
        return asMe((list, me, keep) -> {
            long before = looks;
            Taking.Taken taken = Taking.take(list, me.key, from, given, verify);
            if (taken == null) return null;
            keep.accept(taken.list);
            return new Took(news(list, taken.list), taken.refused, taken.newer, taken.stopped, useless(before, list, taken.list));
        });
    }

    /** `holds`: this phone is out from now on. The rest as in Took. */
    public static final class Heard {
        public final boolean holds;
        public final int news;
        public final boolean stopped;
        public final long useless;
        private Heard(boolean holds, int news, boolean stopped, long useless) { this.holds = holds; this.news = news; this.stopped = stopped; this.useless = useless; }
    }

    /**
     * `from` says that this phone is out. When `from` is in by the own list, the way down to the signer is first taken like any list of that
     * device: what is right in it stays, whatever becomes of the notice, and is not checked again with the next one.
     */
    public synchronized Heard hear(String from, Object notice) {
        return asMe((list, me, keep) -> {
            long before = looks;
            Taking.Taken way = Taking.take(list, me.key, from, notice instanceof Map ? ((Map<?, ?>) notice).get("chain") : null, verify);
            DeviceList wider = way == null ? list : way.list;
            boolean stopped = way != null && way.stopped;
            DeviceList told = stopped ? null : Taking.hear(wider, me.key, from, notice, verify);
            DeviceList kept = told == null ? wider : told;
            keep.accept(kept);
            return new Heard(told != null, news(list, kept), stopped, useless(before, list, kept));
        });
    }

    private static int news(DeviceList before, DeviceList after) { return after.entries.size() - before.entries.size(); }

    private long useless(long before, DeviceList list, DeviceList kept) { return looks - before - signatures(kept) + signatures(list); }

    /** How many signatures these entries carry. */
    private static int signatures(DeviceList list) {
        int all = 0;
        for (Entry entry : list.entries) all += entry.yes == null ? 1 : 2;
        return all;
    }

    /** Why this phone could not come into `root` through `by`, as far as it knows by itself; asked before it leaves another My ID. */
    public synchronized Taking.NoJoin mayJoin(String root, String by) {
        Kept held = read().lists.get(root);
        return held == null ? null : Taking.cannotJoin(held.list, by);
    }

    /** The steps from the first device to this one, for a device that never heard of it (`meet` there); null: it is not in. */
    public synchronized List<Entry> way() {
        Mine mine = mine(read());
        return isIn(mine.list, mine.me.key) ? mine.list.chainOf(mine.me.key) : null;
    }

    /** The device `from` stands nowhere in the list here and shows its way. What it gets for it; null: that way does not hold. */
    public synchronized Taking.Given meet(String from, Object way) {
        return asMe((list, me, keep) -> {
            DeviceList wider = Taking.meet(list, me.key, from, way, verify);
            Taking.Given given = wider == null ? null : Taking.give(wider, me.key, from);
            if (given != null && given.list != null) keep.accept(wider); // one that is out changes nothing here
            return given;
        });
    }

    /** What the device `to` gets from this one; null: nothing. */
    public synchronized Taking.Given give(String to) {
        Mine mine = mine(read());
        return Taking.give(mine.list, mine.me.key, to);
    }

    /** Whether `key` is another device of this person right now. Only such a one may ever be given a company. */
    public boolean trusts(String key) { return trustedList(key) != null; }

    /** The very list that says both devices are in, or null. A ping needs its digest, not a second disk read. */
    synchronized DeviceList trustedList(String key) {
        Mine mine = mine(read());
        DeviceList.Standing standing = mine.list.standing();
        return standing.finished == null && !mine.me.key.equals(key) && standing.in.contains(mine.me.key) && standing.in.contains(key) ? mine.list : null;
    }

    /** What shows the meeting server and a new device that this one was let in; null: it is not in. */
    public synchronized PersonProof proof() {
        Mine mine = mine(read());
        return isIn(mine.list, mine.me.key) ? PersonProof.of(mine.list, mine.me.key) : null;
    }

    /** Signs what a connection needs, with the key this phone is in with or the one it joins with. Never an entry of a list. */
    public synchronized String sign(byte[] data, As as) {
        held();
        Own own = as == As.NOW ? now : next;
        if (own == null) throw PersonError.refuse("There is no key to sign with.");
        if (data.length >= ENTRY.length && Arrays.equals(Arrays.copyOf(data, ENTRY.length), ENTRY)) throw new PersonError("forbidden", "This text is not for a connection.");
        return own.sign(data);
    }

    /** What that key and the other device's share, to find each other on the public relays. */
    public synchronized byte[] pairRoot(byte[] theirs, As as) {
        held();
        Own own = as == As.NOW ? now : next;
        if (own == null) throw PersonError.refuse("There is no key to find a device with.");
        return own.pairRoot(theirs);
    }

    // ------------------------------------------------------------------ how every step runs

    private void held() { if (released) throw PersonError.refuse("Another part of Autark speaks for this device now."); }

    /** The record as it is now; an empty one when there is none yet. */
    private Snapshot read() {
        held();
        PersonRecord.Looked looked = deps.record.look();
        if (looked.why != null) throw new RecordError(looked.why);
        return looked.here == null ? Snapshot.EMPTY : looked.here;
    }

    private <T> T change(PersonRecord.Work<T> work) {
        held();
        return deps.record.change(work);
    }

    private interface Step<T> { T on(DeviceList list, Own me, Consumer<DeviceList> keep); }

    private <T> T asMe(Step<T> step) {
        return change((here, write) -> {
            Mine mine = mine(here);
            return step.on(mine.list, mine.me, list -> write.keep(list, today(entry -> false)));
        });
    }

    private static final class Mine {
        private final DeviceList list;
        private final Own me;
        private Mine(DeviceList list, Own me) { this.list = list; this.me = me; }
    }

    /** This phone's key and list, when it is the key this process opened and may speak with. */
    private Mine mine(Snapshot here) {
        if (now == null || here.now == null || !here.now.key.equals(now.key)) throw PersonError.refuse("This device has no My ID that it can speak for.");
        return new Mine(here.mine().list, now);
    }

    /** Throws while this phone is in a My ID with a key that works: there it leaves first, or the others would list it for good. */
    private void free(Snapshot here, boolean another) {
        if (silent || Look.of(here).is != Look.Is.IN) return;
        if (another && here.mine().list.entries.size() == 1) return; // only its own first entry: nobody else can list it
        throw PersonError.refuse("This device is in a My ID. It has to leave it first.");
    }

    private static String rootOf(DeviceList list) { return list.standing().root; }

    private static boolean isIn(DeviceList list, String key) {
        DeviceList.Standing standing = list.standing();
        return standing.finished == null && standing.in.contains(key);
    }

    private Function<Entry, Seen> today(Predicate<Entry> before) {
        long seen = deps.clock.getAsLong();
        return entry -> new Seen(seen, before.test(entry));
    }
}
