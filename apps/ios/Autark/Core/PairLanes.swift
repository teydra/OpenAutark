// Owns: one pairing with a company that goes two ways at once – the new one, over the public relays and in the home network
// (Find.Asking), and the one through Autark's meeting server that devices before it need (PhonePairing.attempt): one key, one device id
// and one name for both, which of them may join, and the sentence when neither did. Ported from PairLanes.java; join codes are not in
// this app yet.
// Never: a step of either ceremony, what is stored, a screen of its own (Pairing.shows, the codes).
import Foundation

/// What the new way puts on the screen while the old one may still ask for something else.
public enum PairShow: Equatable {
    /// These four are typed on a device of the company.
    case digits(String)
    /// An older device answered too and asks for these eight; nil: not any more.
    case older(String?)
    /// The digits, or the QR code, are right: a person there presses Accept now.
    case right(scanned: Bool)
}

/// One request over the public relays and in the home network, as far as PairLanes needs it.
protocol PairAsking: AnyObject {
    var q: String { get }
    var rk: String { get }
    func stop()
}

extension Find.Asking: PairAsking {}

final class PairLanes: FindAsks {
    /// Begins the new way: what was typed or scanned, the addresses a QR code names, who asks and what goes along.
    typealias Door = (_ to: Find.To, _ at: [String], _ me: Find.Rules.Me, _ about: Find.Fields, _ app: FindAsks) throws -> PairAsking

    static let nothing = "Nothing answered. Ask someone in the company to open Autark and check the number."
    static let noQrDevice = "Nothing answered. Check the internet on both devices, then scan the QR code that is on the screen there now."
    static let declined = "The other device declined."
    static let wrongDigits = "The numbers typed there were wrong three times. Ask again, or use the QR code."
    static let notTaken = "The company could not let this phone in. Look there for the reason, then ask again."
    static let busy = "The other device takes no more requests right now. Try again in a few minutes."
    static let codeOver = "This code has ended. Ask for a new one."
    static let notInTime = "Nobody accepted it in time."
    static let here = "You already have this company on this phone."
    static let unreadable = "This phone could not read the company's answer. Update Autark on both devices, then ask again."
    static let cancelled = "Cancelled."

    /// What both ways are asked for, and with what.
    struct Ask {
        var relay: String
        /// The nine digits; "" with a QR code.
        var digits: String
        /// The company's key, when this phone knew it already: only that company counts.
        var company: String?
        var qr: Find.Qr?
        var name: String
        /// Who joins; nil: the person is asked once (Pairing.whoJoins).
        var person: String?
        var have: [String]
        var mark: String?
        var connector: WebSocketConnector
    }

    /// How long the server may say first whether nine digits are a company.
    var hearFirstMs = 4_000
    /// The old way once more after a search that found nobody.
    var againMs = 30_000
    /// A QR code names one device: it answers soon or not at all.
    var soonMs = 60_000

    private enum Way { case new, old }

    private let ask: Ask
    let pairing: Pairing
    private let codes: CodeHandler
    private let door: Door
    let seed = Crypto.newSeed()
    let deviceId = RemotePair.newDeviceId()
    /// This phone's four digits for both ways; nil with a QR code.
    let four: String?

    /// Everything below is read and changed under it only. What the person sees goes out after it is open again (flush).
    private let lock = NSCondition()
    private let showing = NSRecursiveLock()
    private var screen: [PairShow] = []
    private var claimed: Way?
    private var paired: Paired?
    private var failed: AutarkError?
    /// The best reason so far, for the end when nothing came of it.
    private var met: String?
    private var naming: Future<Joiner?>?
    private var joiner: Joiner?
    private var named = false
    // the new way
    private var asked: PairAsking?
    private var begun = false, out = false, personal = false
    // the old way
    private var old: Pairing?
    private var oldOver: Bool, oldRests = false

    init(_ ask: Ask, pairing: Pairing, door: @escaping Door, codes: @escaping CodeHandler) {
        self.ask = ask
        self.pairing = pairing
        self.door = door
        self.codes = codes
        four = ask.qr == nil ? Find.Asking.newDigits() : nil
        oldOver = ask.qr != nil // an older device shows none of these
    }

    /// Asks until one way has it or both are over; on the pairing's thread.
    func run() throws -> Paired {
        pairing.goes(both: self)
        defer { pairing.goes(both: nil) }
        if pairing.cancelled { stop() }
        // What names a company for certain needs no server for that.
        let certain = ask.qr != nil || Crypto.shiftedCompanyId(ask.digits)
        if certain { asksWho() }
        if ask.qr != nil { later(milliseconds: soonMs) { [weak self] in self?.soon() } }
        if lock.guarded({ !oldOver }) { spawn("autark-pair-server") { self.goesOld() } }
        if !certain {
            rest(hearFirstMs, first: true)
            if lock.guarded({ !begun && !personal && !over }) { asksWho() }
        }
        lock.lock(); defer { lock.unlock() }
        while !over { lock.wait() }
        guard let paired = paired else { throw failed ?? AutarkError(PairLanes.cancelled) }
        return paired
    }

    private var over: Bool { paired != nil || failed != nil }

    /// The person left, or the app: whoever was asked hears it.
    func stop() { step { ends(PairLanes.cancelled) } }

    private func asksWho() {
        do { _ = try who(true) } catch { step { ends(PairLanes.sentence(error)) } }
    }

    /// Who joins, once the code is known to be a company's; the new way begins with it. Asked once, whoever needs it first; the others
    /// wait for the same answer. nil: nobody is named. `company` false: an older My ID, which only the old way knows.
    func who(_ company: Bool) throws -> Joiner? {
        if !company {
            lock.guarded {
                if !begun { personal = true; out = true }
                lock.broadcast()
            }
            return nil
        }
        let (waiting, first) = lock.guarded { () -> (Future<Joiner?>, Bool) in
            if let waiting = naming { return (waiting, false) }
            let waiting = Future<Joiner?>()
            naming = waiting
            return (waiting, true)
        }
        if !first { return try waiting.get(timeout: Date.distantFuture.timeIntervalSinceNow) }
        do {
            let person = Membership.label(ask.person)
            let who: Joiner? = !person.isEmpty ? Joiner(name: person, fresh: false) : pairing.whoJoins == nil ? nil : try pairing.who(nil)
            step {
                joiner = who
                named = true
                begin(who)
            }
            waiting.complete(who)
            return who
        } catch {
            waiting.fail(error)
            throw error
        }
    }

    /// Whether who joins is settled.
    var answered: Bool { lock.guarded { named } }

    /// Whether the four digits stand on the screen, so that an older device's come beside them.
    var shows: Bool { lock.guarded { begun && !out && four != nil } }

    /// An older device's eight digits beside the four.
    func older(_ eight: String) { step { screen.append(.older(eight)) } }

    /// What the person typed goes to the old way: only an older device asks for it.
    func typed(_ text: String) -> Pairing.Typed? { lock.guarded { old }?.typed(text) }

    func resumed() { lock.guarded { old }?.resumed() }

    // MARK: the new way

    private func begin(_ who: Joiner?) {
        if begun || personal || over || claimed == .old || pairing.cancelled { return }
        begun = true
        do {
            let seed = self.seed
            let me = Find.Rules.Me(key: Crypto.b64url(Crypto.ed25519Public(seed: seed)), sign: { Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8($0))) })
            let to: Find.To
            if let qr = ask.qr { to = .qr(qr) } else { to = try .number(ask.digits, four ?? "") }
            var about = Find.Fields(("dev", Find.Value(any: RemotePair.about(deviceId: deviceId, name: ask.name, seed: seed))))
            if let who = who { about["name"] = .text(who.name) }
            asked = try door(to, ask.qr?.at ?? [], me, about, self)
        } catch { out = true } // the old way is left
        if !out, let four = four { screen.append(.digits(four)) }
        lock.broadcast()
        quiet()
    }

    func found(_ taker: Find.Rules.Met) {
        step {
            if !claim(.new) { asked?.stop(); return }
            if ask.have.contains(taker.id) { ends(PairLanes.here); return }
            screen.append(.right(scanned: ask.qr != nil))
        }
    }

    func keep(_ done: Find.Fields, _ taker: Find.Rules.Met, _ kept: Find.Asker.Kept) {
        step {
            guard !over, claimed == .new else { kept.no(); return }
            guard let read = read(done, taker) else { kept.no(); ends(PairLanes.unreadable); return }
            pairing.keeps(kept)
            paired = read
            lock.broadcast()
        }
    }

    /// The company in a device's last word: from the one that proved itself, for this phone, and of the number that was asked for.
    private func read(_ done: Find.Fields, _ taker: Find.Rules.Met) -> Paired? {
        guard let grant = Proofs.openGrant(sessionKey: taker.session, transcript: taker.q, sealed: done["grant"]?.any),
              let company = Membership.of(grant, myPub: Crypto.b64url(Crypto.ed25519Public(seed: seed))), company.companyPub == taker.id,
              ask.company == nil || ask.company == company.companyPub,
              ask.digits.isEmpty || Crypto.matchesCompany(company.companyPub, code: ask.digits),
              let id = (grant["phone"] as? JSONObject).flatMap({ Json.str($0, "deviceId") }), PairLanes.deviceId(id),
              let dev = done["dev"]?.object, let key = dev["pub"]?.text, key == taker.key, let raw = Crypto.fromB64url(key) else { return nil }
        let fingerprint = Crypto.fingerprint(raw)
        var pcs = Membership.pcs(grant)
        if !pcs.contains(where: { $0.fingerprint == fingerprint }) {
            pcs.insert(Pc(fingerprint: fingerprint, publicKey: key, name: dev["name"]?.text ?? "PC", deviceId: dev["id"]?.text), at: 0)
        }
        return Paired(relay: ask.relay, seed: Crypto.b64url(seed), deviceId: id, pcs: pcs, company: company, by: fingerprint)
    }

    private static func deviceId(_ id: String) -> Bool {
        let tail = id.utf8.dropFirst(4)
        return id.utf8.starts(with: "dev_".utf8) && 10...40 ~= tail.count && tail.allSatisfy { 97...122 ~= $0 || 48...57 ~= $0 }
    }

    func end(_ why: String?) {
        guard let why = why else { return }
        step {
            if over || claimed == .old { return }
            out = true
            switch why {
            case "declined": ends(PairLanes.declined)
            case "wrong": ends(PairLanes.wrongDigits)
            case "ended": ends(ask.qr != nil ? PairLanes.codeOver : PairLanes.notTaken)
            default:
                if why == "busy", met == nil { met = PairLanes.busy }
                if claimed == .new { ends(why == "broken" ? PairLanes.notTaken : why == "busy" ? PairLanes.busy : PairLanes.notInTime) } else { quiet() }
            }
        }
    }

    /// A code names one device; when that one has not answered by now, it will not.
    private func soon() {
        step {
            if over || claimed != nil || out { return }
            out = true
            asked?.stop()
            quiet()
        }
    }

    // MARK: the old way, through our server

    /// On its own thread, one request after the other while it reaches nobody.
    private func goesOld() {
        var renamed: Joiner?, answeredFor: String?
        while true { // each time over a new connection: the person took their time, and only the devices there now count
            let one = Pairing(limitMs: pairing.limitMs)
            one.sharing = pairing
            one.lostPace = pairing.lostPace
            one.lostTry = pairing.lostTry
            let (go, who) = lock.guarded { () -> (Bool, Joiner?) in
                if over || claimed == .new { return (false, nil) }
                old = one
                oldRests = false
                return (true, renamed ?? joiner)
            }
            if !go { return }
            do {
                let got = try PhonePairing.attempt(relay: ask.relay, code: ask.digits, company: ask.company, opened: ask.company != nil, name: ask.name, pairing: one, connector: ask.connector, have: ask.have,
                                                   mark: ask.mark, back: nil, person: ask.person, joiner: who, answeredFor: answeredFor, lanes: self, codes: codes)
                lock.guarded {
                    old = nil
                    if !over { paired = got }
                    lock.broadcast()
                }
                return
            } catch let nameless as RemotePair.Nameless {
                answeredFor = nameless.company
                do {
                    if let note = nameless.note { // the company's own no to that name: who joins is asked again, for this way alone
                        if !lock.guarded({ claim(.old) }) { return }
                        renamed = try pairing.who(note)
                    } else { _ = try self.who(true) }
                } catch {
                    step { ends(PairLanes.sentence(error)) }
                    return
                }
            } catch {
                var again = false
                step { again = oldFailed(one, error) }
                if !again { return }
                rest(againMs, first: false)
            }
        }
    }

    /// True: nobody was reached, so it asks again.
    private func oldFailed(_ one: Pairing, _ error: Error) -> Bool {
        old = nil
        if over || claimed == .new { return false }
        let said = PairLanes.sentence(error), unreached = PhonePairing.unreached(one, error)
        if unreached, !out { oldRests = true; return true }
        oldOver = true
        if !unreached {
            if claimed == .old || one.asked?.settled == true || said == RemotePair.takesNoName { ends(said); return false }
            met = said
            screen.append(.older(nil))
        }
        quiet()
        return false
    }

    /// Whether the old way may still join (RemotePair.claim).
    func claimOld() -> Bool { lock.guarded { claim(.old) } }

    /// What the old request says the new one is, so that a device that hears both shows one; nil while there is none.
    var ask2: String? { lock.guarded { asked == nil || out || claimed != nil ? nil : asked!.q + "|" + asked!.rk } }

    // MARK: both; the lock is held

    private func claim(_ way: Way) -> Bool {
        if over || claimed != nil && claimed != way { return false }
        if claimed == nil {
            claimed = way
            if way == .new { endOld() } else if !out { asked?.stop() }
            lock.broadcast()
        }
        return true
    }

    private func endOld() {
        let one = old
        old = nil
        oldOver = true
        one?.cancel()
    }

    /// Nothing is left to wait for.
    private func quiet() {
        if over || claimed != nil || !out { return }
        if !oldOver && !oldRests { return } // the server's answer or a person there is still awaited
        ends(met ?? (ask.qr != nil ? PairLanes.noQrDevice : PairLanes.nothing))
    }

    private func ends(_ why: String) {
        if over { return }
        failed = AutarkError(why)
        endOld()
        if !out { asked?.stop() }
        lock.broadcast()
    }

    // MARK: -

    /// Changes something under the lock, then shows what came of it.
    private func step(_ body: () -> Void) {
        lock.guarded(body)
        showing.lock(); defer { showing.unlock() } // in their order
        while let next = lock.guarded({ screen.isEmpty ? nil : screen.removeFirst() }) { pairing.shows?(next) }
    }

    /// Until the time is up or it is over; `first`: or the company is known.
    private func rest(_ ms: Int, first: Bool) {
        let until = Date().addingTimeInterval(Double(ms) / 1000)
        lock.lock(); defer { lock.unlock() }
        while !over, claimed == nil, !(first && (begun || personal)) { if !lock.wait(until: until) { return } }
    }

    private static func sentence(_ error: Error) -> String { (error as? AutarkError)?.message ?? "The other device's answer could not be read." }
}
