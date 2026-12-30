// Owns: the static half of PhoneConnection (B-084 split, kept out so that file does not grow) – pairing a new phone key
// with the company a code names (identity-sync P5: a Company ID or My ID; RelayLink.find checks each device's certificate,
// PairLanes asks over the public relays at the same time; relay/RemotePair runs the request – the devices found are asked in order until one answers, a stale entry does not end
// the search; with nine typed digits alone, or with a link another app opened, the first that took the request up is the only
// one. PairTarget says which company is meant. This phone shows a code that the person types on the other device; an older device
// then shows its own, and nothing counts before the person typed that one here: CodeCheck), the pairing it keeps (its id, the company's PCs from the grant as pins, the certificate, row and
// company), reading the pinned PCs back from storage or phoneUse.attach (F29: with their direct addresses), whether two
// lists pin the same PCs, and the order the phone dials in (its pins, then the company's unpinned devices as the fallback).
// The connection of a request, and what a lost one means for it, is PairWay's.
// Never: keeps state, stores anything, or reaches a device outside the pairing request.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class PhonePairing {
    private PhonePairing() {}

    /** `wanted`: PairTarget's text. A device that ends the way back (RemotePair.AskAgain) is asked once more, as by a new phone. */
    static PhoneConnection.Paired pair(String relay, String wanted, String name, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes) throws IOException {
        return pair(relay, wanted, name, pairing, codes, PairLanes.door(Finding.pairing()));
    }

    /** With the company's key (an older PC's link or QR code, an offer, the way back) our server is asked alone: only older devices make those,
     *  and only there this phone can prove who it was. Nobody reached on the way back: then it asks both ways, by number, as a new phone. */
    static PhoneConnection.Paired pair(String relay, String wanted, String name, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes, PairLanes.Door door) throws IOException {
        try {
            PairTarget target = PairTarget.of(wanted);
            if (door == null && target.qr != null) throw new IOException(PairLanes.NO_QR_DEVICE);
            if (door != null && target.companyKey == null) return new PairLanes(relay, target, name, pairing, codes, door).run();
            boolean back = pairing.back != null;
            try {
                try { return ask(relay, target, name, pairing, codes, null); }
                catch (RemotePair.AskAgain again) { pairing.back = null; return ask(relay, target, name, pairing, codes, null); }
            } catch (IOException error) {
                if (door == null || !back || pairing.cancelled || pairing.exchange != null || error instanceof RelayLink.UpdateRequired) throw error;
                pairing.nobody = false;
                return new PairLanes(relay, target.typed(), name, pairing, codes, door).run();
            }
        } catch (IllegalArgumentException error) { throw new IOException(error.getMessage() == null ? "The other device's answer could not be read." : error.getMessage(), error); }
    }

    /** Through our server. `lanes`: the other way asks too, and only one of them may join; else null. */
    static PhoneConnection.Paired ask(String relay, PairTarget target, String name, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes, PairLanes lanes) throws IOException {
        byte[] seed = lanes == null ? Crypto.newSeed() : lanes.seed;
        try {
            PairWay way = new PairWay(relay, seed, pairing);
            List<RelayLink.Found> found = way.find(target);
            pairing.nobody = found.isEmpty();
            if (found.isEmpty()) throw new IOException("No device with this code is online. Open Autark on a device of that company and check the code there.");
            // The certificate says what the code means before anything is asked: a Company ID needs to know who joins.
            boolean company = Crypto.companyMatches(found.get(0).cert.company, target.digits);
            String account = lanes != null ? lanes.who(company) : pairing.whoJoins != null && company ? pairing.account() : null;
            if (lanes != null) pairing.fresh = lanes.fresh();
            if (account != null) { // choosing takes its time: the link may have ended, and only the devices there now count
                found = way.find(target);
                if (found.isEmpty()) throw new IOException("No device of that company is online any more. Try again.");
            }
            String deviceId = lanes == null ? RemotePair.newDeviceId() : lanes.deviceId;
            IOException first = null;
            for (RelayLink.Found device : found) { // that person's own devices first (RelayLink.find); a person accepts on any device of the company
                if (pairing.cancelled) break;
                RemotePair exchange = new RemotePair(way.to(device, target.digits), seed, deviceId, name);
                exchange.now = pairing.clock;
                exchange.digitsAlone = target.digitsAlone();
                exchange.have = pairing.have;
                exchange.mark = pairing.mark;
                exchange.back = pairing.back == null ? null : pairing.back.apply(Crypto.b64url(Crypto.ed25519Public(seed)));
                exchange.invite = target.invite;
                if (lanes != null) { exchange.four = lanes.four; exchange.ask2 = lanes.ask2(); exchange.claim = lanes::claimOld; }
                pairing.exchange = exchange;
                RemotePair.Asked asked;
                try { asked = exchange.ask(target.digits, Crypto.b64url(device.publicKey), device.cert.company, account, pairing.fresh); }
                catch (IOException error) {
                    if (exchange.revealed) exchange.cancel(); // it may hold the request already: no row waits there for a code nobody has
                    if (error instanceof RemotePair.AccountRefused) throw error; // the company's answer, not this device's: an older one might take the name
                    if (exchange.digitsAlone && exchange.revealed) throw error; // a device took it up: no other one is asked
                    if (first == null || error instanceof RelayLink.UpdateRequired) first = error;
                    continue;
                }
                if (pairing.cancelled) break; // no code on a screen that was left
                if (account != null) exchange.joinAs(asked, account, pairing.fresh);
                RemotePair.Accepted accepted;
                if (target.invite != null) { exchange.redeem(asked); accepted = exchange.await(asked, () -> pairing.cancelled); }
                else accepted = exchange.digitsAlone && !asked.types ? compared(exchange, asked, account, pairing, codes) : waited(exchange, asked, account, pairing, codes, lanes != null && lanes.shows());
                for (RemotePair.Accepted extra : accepted.companies)
                    pairing.companies.add(new PhoneConnection.Paired(relay, Crypto.b64url(seed), extra.deviceId, extra.pcs, extra.company));
                pairing.missed = accepted.missed;
                return paired(relay, seed, accepted.deviceId, accepted.pcs, accepted.company, Crypto.b64url(device.publicKey), asked.pcName, asked.pcDeviceId); // the key it proved in remote2
            }
            throw first != null ? first : new IOException("Cancelled.");
        } finally { pairing.end(); }
    }

    /** The company this phone is in now; the device that let it in (`key`) stands first when the grant does not list it. */
    static PhoneConnection.Paired paired(String relay, byte[] seed, String deviceId, List<PhoneConnection.Pc> granted, Membership company, String key, String pcName, String pcDeviceId) {
        String answered = Crypto.fingerprint(Crypto.fromB64url(key));
        List<PhoneConnection.Pc> pcs = new ArrayList<>(granted);
        boolean listed = false;
        for (PhoneConnection.Pc pc : pcs) listed |= pc.fingerprint.equals(answered);
        if (!listed) pcs.add(0, new PhoneConnection.Pc(answered, key, pcName, pcDeviceId));
        return new PhoneConnection.Paired(relay, Crypto.b64url(seed), deviceId, pcs, company, answered);
    }

    /** The code shows, and a person types it there – or accepts there, on an older device. */
    private static RemotePair.Accepted waited(RemotePair exchange, RemotePair.Asked asked, String account, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes, boolean both) throws IOException {
        if (asked.last != null && both) codes.older(asked.shown());
        else if (asked.last != null) codes.type(asked.shown(), null, null); // nothing the other device says about itself stands beside these
        else if (asked.types) codes.type(asked.shown(), asked.name(), asked.joining(account));
        else codes.code(asked.code, asked.name(), asked.joining(account));
        return exchange.await(asked, () -> pairing.cancelled);
    }

    /** Nine digits alone or an opened link, and an older device: the person first types the four digits it shows. Only then this phone asks there for the
     *  answer and says what it holds (AboutPhone); an Accept that comes before waits there (requests.ts), and the cancel takes it back. */
    private static RemotePair.Accepted compared(RemotePair exchange, RemotePair.Asked asked, String account, PhoneConnection.Pairing pairing, PhoneConnection.Codes codes) throws IOException {
        CodeCheck check = new CodeCheck(asked.code);
        pairing.check = check;
        if (pairing.cancelled) check.end();
        try {
            codes.check(check);
            check.passed(RemotePair.REQUEST_MS);
        } catch (IOException error) { exchange.cancel(); throw error; }
        return waited(exchange, asked, account, pairing, codes, false);
    }

    /** PCs from storage JSON or from phoneUse.attach's `pcs` (keys fingerprint, publicKey, name, deviceId); bad rows are skipped. */
    static List<PhoneConnection.Pc> pcsOf(Object value) {
        List<PhoneConnection.Pc> out = new ArrayList<>();
        if (!(value instanceof List)) return out;
        for (Object item : (List<?>) value) {
            if (!(item instanceof Map) || out.size() >= 16) continue;
            @SuppressWarnings("unchecked") Map<String, Object> row = (Map<String, Object>) item;
            String fp = Json.str(row, "fingerprint"), pub = Json.str(row, "publicKey");
            if (fp == null || pub == null || !fp.matches("[0-9a-f]{64}")) continue;
            try { if (!Crypto.fingerprint(Crypto.fromB64url(pub)).equals(fp)) continue; } catch (IllegalArgumentException error) { continue; }
            out.add(new PhoneConnection.Pc(fp, pub, Json.str(row, "name"), Json.str(row, "deviceId"), addressesOf(row.get("addresses"))));
        }
        return out;
    }

    /** F29: a PC's direct addresses (http(s) base URLs DirectPipe can dial, at most 8); anything else is skipped. */
    static List<String> addressesOf(Object value) {
        List<String> out = new ArrayList<>();
        if (!(value instanceof List)) return out;
        for (Object item : (List<?>) value) {
            if (item instanceof String && DirectPipe.url((String) item) != null && !out.contains(item) && out.size() < DirectPipe.MAX_ADDRESSES) out.add((String) item);
        }
        return out;
    }

    /** The fingerprints the phone dials, in its order of preference: its pinned PCs; then (P5) the unpinned devices of its
     *  company the meeting server shows – while none of the pinned is online there, minus those whose channel failed on this
     *  server connection (`failed`: another phone of the company never answers one) – and always one whose channel stands. */
    static List<String> order(List<PhoneConnection.Pc> pins, java.util.function.Predicate<String> online, java.util.Collection<String> mates,
                              java.util.function.Predicate<String> live, java.util.Set<String> failed) {
        List<String> out = new ArrayList<>();
        boolean pinnedOnline = false;
        for (PhoneConnection.Pc pc : pins) { out.add(pc.fingerprint); pinnedOnline |= online.test(pc.fingerprint); }
        for (String fp : mates) if (!out.contains(fp) && (live.test(fp) || (!pinnedOnline && !failed.contains(fp)))) out.add(fp);
        return out;
    }

    /** True when both lists pin the same PC keys (order and names aside). */
    static boolean samePins(List<PhoneConnection.Pc> a, List<PhoneConnection.Pc> b) {
        java.util.Set<String> x = new java.util.HashSet<>(), y = new java.util.HashSet<>();
        for (PhoneConnection.Pc pc : a) x.add(pc.fingerprint + " " + pc.publicKey);
        for (PhoneConnection.Pc pc : b) y.add(pc.fingerprint + " " + pc.publicKey);
        return x.equals(y);
    }
}
