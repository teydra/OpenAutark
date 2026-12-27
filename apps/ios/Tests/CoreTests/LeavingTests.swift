// Owns: a person's leave on this phone – hearing it (a pinned PC's bare word, any other device's only with a leave a pinned PC signed for
// this phone's key), the wish kept while no PC takes it (Leaving) and the quiet telling (LeaveTeller), through the meeting server and the
// devices of TestSupport. The signed sample was made with the desktop's shared/company/proofs.ts and throwaway keys.
import XCTest
@testable import AutarkCore

final class LeavingTests: XCTestCase {
    private let pcSeed = Bytes(repeating: 0x07, count: 32)
    private let phoneSeed = Bytes(repeating: 0x09, count: 32)
    private let at: Int64 = 1_766_400_000_123
    /// When the person wished to leave: a wish older than a year ends by itself.
    private let wished = Clock.nowMs() - 60_000

    private struct World {
        let relay = FakeRelay()
        let company = FakeCompany()
        let pc: FakeRelay.Pc
        let laptop: FakeRelay.Pc
        init(pcSeed: Bytes) {
            pc = FakeRelay.Pc(seed: pcSeed, company: company)
            laptop = FakeRelay.Pc(seed: Bytes(repeating: 0x27, count: 32), company: company, device: 4, name: "Laptop")
            relay.attachPcs = [pc.attachRow]
        }
    }

    private func key(_ seed: Bytes) -> String { Crypto.b64url(Crypto.ed25519Public(seed: seed)) }

    /// This phone as `w`'s company accepted it: it pins the PC, not the laptop.
    private func paired(_ w: World, seed: Bytes? = nil) -> Paired {
        let seed = seed ?? phoneSeed
        return Paired(relay: "wss://relay.test/autark", seed: Crypto.b64url(seed), deviceId: "dev_phone",
                      pcs: Paired.pcsOf([w.pc.attachRow] as [Any]), company: w.company.membership(phoneSeed: seed))
    }

    private func leave(by seed: Bytes, keys: [Bytes]) -> JSONObject {
        let names = keys.map { key($0) }
        let text = Proofs.leaveText(user: "2", keys: names, at: at, by: key(seed))
        return ["user": "2", "keys": names as [Any], "at": Double(at), "by": key(seed), "sig": Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(text)))]
    }

    /// The device says these frames once the phone is in; what it hears besides calls lands in `heard`.
    private func says(_ pc: FakeRelay.Pc, _ frames: [JSONObject], thenCloses: Bool = false, heard: Locked<[String]> = Locked([])) {
        pc.onPeer = { peer, _ in
            let calls = peer.onMessage
            peer.onMessage = { message in
                if let type = message["t"] as? String { heard.with { $0.append(type) } }
                calls?(message)
            }
            spawn("says") {
                guard (try? peer.authenticated.get(timeout: 10)) == true else { return }
                for frame in frames { peer.send(frame) }
                if thenCloses { peer.close() }
            }
        }
    }

    private func connect(_ w: World, _ log: Locked<[String]>) -> PhoneConnection {
        let connection = PhoneConnection(paired: paired(w), connector: w.relay, status: { _, _ in })
        connection.onLeft { answer in log.with { $0.append("kept") }; answer() }
        connection.startQuiet()
        return connection
    }

    /// A channel's frames arrive in order: once this is answered, what the device said before was read.
    private func roundTrip(_ connection: PhoneConnection) {
        let done = Future<Bool>()
        connection.pageLink.appCall("ping", [:]) { _ in done.complete(true) }
        XCTAssertTrue((try? done.get(timeout: 10)) == true)
    }

    // MARK: hearing it

    func testAPinnedPcsWordCountsOnceAndIsAnsweredAfterItWasKept() {
        let w = World(pcSeed: pcSeed), log = Locked([String]())
        w.relay.addPc(w.pc)
        says(w.pc, [["t": "left"], ["t": "left"]], heard: log)
        let connection = connect(w, log)
        defer { connection.stop() }
        eventually(10, "both words answered") { log.value.filter { $0 == "leftHeard" }.count == 2 }
        XCTAssertEqual(log.value, ["kept", "leftHeard", "leftHeard"], "kept once, before the first answer")
    }

    func testAPinnedPcsWordIsHeardAlthoughItClosesAtOnce() {
        for _ in 0..<20 {
            let w = World(pcSeed: pcSeed), log = Locked([String]())
            w.relay.addPc(w.pc)
            says(w.pc, [["t": "left"]], thenCloses: true)
            let connection = connect(w, log)
            defer { connection.stop() }
            if !eventually(10, "the word before the close", { log.value == ["kept"] }) { return }
        }
    }

    func testAClosedLinkAloneNeverMeansIt() {
        let w = World(pcSeed: pcSeed), log = Locked([String]())
        w.relay.addPc(w.pc)
        says(w.pc, [], thenCloses: true)
        let connection = connect(w, log)
        defer { connection.stop() }
        eventually(10, "tried") { !w.relay.peers.isEmpty }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(log.value, [])
    }

    func testABareWordFromAnUnpinnedDeviceIsWorthless() {
        let w = World(pcSeed: pcSeed), log = Locked([String]())
        w.relay.addPc(w.laptop)
        says(w.laptop, [["t": "left"]], heard: log)
        let connection = connect(w, log)
        defer { connection.stop() }
        eventually(10, "linked to the laptop") { connection.pc == w.laptop.fingerprint }
        roundTrip(connection)
        XCTAssertEqual(log.value, [], "neither acted on nor answered")
    }

    func testACourierWithAPinnedPcsLeaveCounts() {
        let w = World(pcSeed: pcSeed), log = Locked([String]())
        w.relay.addPc(w.laptop)
        says(w.laptop, [["t": "left", "left": leave(by: pcSeed, keys: [Bytes(repeating: 0x05, count: 32), phoneSeed])]], heard: log)
        let connection = connect(w, log)
        defer { connection.stop() }
        eventually(10, "answered") { log.value.contains("leftHeard") }
        XCTAssertEqual(log.value, ["kept", "leftHeard"], "kept before it is answered")
    }

    private func courierIsIgnored(_ leave: (World) -> JSONObject, _ why: String, line: UInt = #line) {
        let w = World(pcSeed: pcSeed), log = Locked([String]())
        w.relay.addPc(w.laptop)
        says(w.laptop, [["t": "left", "left": leave(w)]], heard: log)
        let connection = connect(w, log)
        defer { connection.stop() }
        eventually(10, "linked to the laptop") { connection.pc == w.laptop.fingerprint }
        roundTrip(connection)
        XCTAssertEqual(log.value, [], why, line: line)
    }

    func testACouriersLeaveWithAWrongSignatureIsIgnored() {
        courierIsIgnored({ w in
            var forged = self.leave(by: w.laptop.seed, keys: [self.phoneSeed])
            forged["by"] = self.key(self.pcSeed) // names the pinned PC, signed by the laptop
            return forged
        }, "not the pinned PC's signature")
        courierIsIgnored({ _ in
            var later = self.leave(by: self.pcSeed, keys: [self.phoneSeed])
            later["at"] = Double(self.at + 1)
            return later
        }, "the time is part of what was signed")
    }

    func testACouriersLeaveSignedByAnUnpinnedDeviceIsIgnored() {
        courierIsIgnored({ w in self.leave(by: w.laptop.seed, keys: [self.phoneSeed]) }, "a true signature of a PC this phone does not pin")
    }

    func testACouriersLeaveThatDoesNotNameThisPhoneIsIgnored() {
        courierIsIgnored({ _ in self.leave(by: self.pcSeed, keys: [Bytes(repeating: 0x05, count: 32)]) }, "another device's leave")
    }

    func testTheDesktopsOwnLeaveIsRead() throws {
        let text = "wf-left-v1|3|_RckOFqgx1tk-3jNYC-h2ZH96_drE8WO1wLqyDXp9hg,bnoc3Smwt4_ROvTFWY_v9O8qlxZuPKby5Pv8zYBQW_E|1766400000123|6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw"
        let leave = try Json.object("""
        {"user":"3","keys":["_RckOFqgx1tk-3jNYC-h2ZH96_drE8WO1wLqyDXp9hg","bnoc3Smwt4_ROvTFWY_v9O8qlxZuPKby5Pv8zYBQW_E"],"at":1766400000123,\
        "by":"6kpsY-KcUgq-9VB7Ey7F-ZVHdq6-vnuSQh7qaRRG0iw","sig":"tNtVQUG0IzwVN3uAwQcgSs6TTO9woAxZYKA7_DQulLweot6Xli01WIzxWB_0_mz1KPO4e7FzfPOcZPK2Xyz5AA"}
        """)
        let keys = (leave["keys"] as? [Any] ?? []).compactMap { $0 as? String }
        XCTAssertEqual(Proofs.leaveText(user: "3", keys: keys, at: at, by: key(pcSeed)), text)
        XCTAssertTrue(Proofs.leaves(leave, own: key(phoneSeed), pins: [key(pcSeed)]))
        let bad: [(String, Any)] = [("user", "4"), ("user", "3|x"), ("user", 3.0), ("at", 1766400000123.5), ("at", "1766400000123"),
                                    ("keys", [Any]()), ("keys", [key(phoneSeed), 1.0] as [Any]), ("by", ""), ("sig", "")]
        for (field, value) in bad {
            var changed = leave
            changed[field] = value
            XCTAssertFalse(Proofs.leaves(changed, own: key(phoneSeed), pins: [key(pcSeed)]), "\(field) = \(value)")
        }
        XCTAssertFalse(Proofs.leaves(nil, own: key(phoneSeed), pins: [key(pcSeed)]))
    }

    // MARK: the kept wish

    /// The phone after "on all my devices" found no PC: the wish kept, the company off the list.
    private func gone(_ w: World, _ store: StringStore, _ paired: Paired? = nil, alone: Bool = false) -> Leaving {
        let companies = Companies(store: store), leaving = Leaving(store: store), it = paired ?? self.paired(w)
        let id = companies.add(it)
        leaving.keep(it, at: wished, port: 47921, alone: alone)
        XCTAssertEqual(leaving.unfinished.map { $0.key }, [key(phoneSeed)], "kept before anything goes")
        XCTAssertEqual(leaving.unfinished.map { $0.port }, [47921], "and which page's data goes")
        _ = companies.remove(id)
        leaving.removed(key(phoneSeed))
        return leaving
    }

    private func leaves(_ w: World) -> [JSONObject] { w.relay.frameSides.flatMap { $0.calls(LeaveTeller.method) } }

    private func takesIt(_ pc: FakeRelay.Pc) { pc.onPeer = { _, frames in frames.answers[LeaveTeller.method] = { _ in ["ok": true] as JSONObject } } }

    func testNoPcAnswersTheCompanyIsGoneAndTheWishStays() {
        let w = World(pcSeed: pcSeed), store = MemoryStore()
        let leaving = gone(w, store)
        let companies = Companies(store: store)
        XCTAssertEqual(companies.ids, [])
        XCTAssertNil(companies.currentPaired)
        XCTAssertFalse(companies.listJson(pcName: nil).contains("Teydra"), "the page's list knows nothing of it")
        XCTAssertEqual(leaving.wishes.map { $0.key }, [key(phoneSeed)])
        XCTAssertEqual(leaving.wishes.map { $0.at }, [wished])
        XCTAssertEqual(leaving.wishes.first?.paired.pcs, paired(w).pcs)
        XCTAssertEqual(leaving.wishes.first?.paired.company?.companyPub, w.company.pub)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        defer { teller.stop(key(phoneSeed)) }
        eventually(10, "at the meeting server") { w.relay.helloCount > 0 }
        XCTAssertEqual(leaving.wishes.count, 1)
        XCTAssertFalse((store.get("leaving") ?? "").contains("companyKey"), "the company's private key is not kept")
    }

    func testAPcThatComesOnlineLaterIsToldOnceWithTheTimeOfTheWish() {
        let w = World(pcSeed: pcSeed), store = MemoryStore()
        let leaving = gone(w, store)
        takesIt(w.pc)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        teller.tryNow() // to the front meanwhile: still one connection
        eventually(10, "waiting at the meeting server") { w.relay.helloCount == 1 }
        w.relay.pcCameOnline(w.pc)
        eventually(10, "told") { leaving.wishes.isEmpty }
        teller.tryNow()
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertEqual(leaves(w).map { $0["at"] as? Double }, [Double(wished)])
        XCTAssertEqual(w.relay.connects, 1)
        XCTAssertNil(store.get("leaving"), "nothing of the pairing is left")
    }

    func testAKilledAppFinishesAtItsNextStart() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), it = paired(w)
        Leaving(store: store).keep(it, at: wished, port: 47921) // killed before the company went
        XCTAssertEqual(Leaving(store: store).unfinished.map { $0.key }, [key(phoneSeed)], "the next start takes it off the list")
        let early = LeaveTeller(leaving: Leaving(store: store), connector: w.relay)
        early.tryNow()
        XCTAssertEqual(w.relay.connects, 0, "never a second connection beside the company's own")
        Leaving(store: store).removed(key(phoneSeed))
        XCTAssertEqual(Leaving(store: store).unfinished.map { $0.key }, [])
        XCTAssertEqual(Leaving(store: store).wishes.map { $0.at }, [wished], "and the wish is still to be told")
        Leaving(store: store).heard(it, port: 47921) // a PC took it; killed again before the company went
        XCTAssertEqual(Leaving(store: store).unfinished.map { $0.key }, [key(phoneSeed)])
        XCTAssertEqual(Leaving(store: store).wishes.count, 0, "nothing more to tell")
        Leaving(store: store).removed(key(phoneSeed))
        XCTAssertNil(store.get("leaving"))

        XCTAssertEqual(gone(w, store).wishes.count, 1) // killed while no PC answers
        takesIt(w.pc)
        w.relay.addPc(w.pc)
        let next = Leaving(store: store)
        let teller = LeaveTeller(leaving: next, connector: w.relay)
        teller.tryNow()
        eventually(10, "told by the next process") { next.wishes.isEmpty }
        XCTAssertEqual(leaves(w).map { $0["at"] as? Double }, [Double(wished)])
    }

    /// WebKit may take long over the page's data, or never answer: the PC hears the wish meanwhile, and the data still goes at the next start.
    func testTheTellingDoesNotWaitForThePagesDataAndItsMarkOutlivesTheWish() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), leaving = Leaving(store: store)
        takesIt(w.pc)
        w.relay.addPc(w.pc)
        leaving.keep(paired(w), at: wished, port: 47921)
        leaving.offList(key(phoneSeed))
        XCTAssertEqual(leaving.unfinished.map { $0.port }, [47921])
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        defer { teller.stop(key(phoneSeed)) }
        teller.tryNow()
        eventually(10, "told") { leaving.wishes.isEmpty }
        XCTAssertEqual(leaves(w).map { $0["at"] as? Double }, [Double(wished)])
        XCTAssertEqual(Leaving(store: store).unfinished.map { $0.port }, [47921], "a yes is no word about this phone's own copy")
        XCTAssertFalse((store.get("leaving") ?? "").contains("seed"), "the pairing itself is gone")
        leaving.removed(key(phoneSeed))
        XCTAssertNil(store.get("leaving"))
    }

    /// Joined again the way the app joins: by a link, with a decision on the PC.
    private func joinAgain(_ w: World) throws -> Paired {
        let codes = Locked(0), done = Future<Paired>()
        spawn("pair-test") {
            do {
                done.complete(try PhonePairing.pair(relay: "wss://relay.test/autark", code: w.company.companyId, company: w.company.pub, name: "iPhone", pairing: Pairing(), connector: w.relay,
                                                    codes: { _, _, _, _ in codes.with { $0 += 1 } }))
            } catch { done.fail(error) }
        }
        eventually(5, "code shown") { codes.value > 0 }
        w.pc.remote.decision.complete(true)
        return try done.get(timeout: 10)
    }

    func testJoiningAgainMakesANewKeyWithdrawsTheWishAndNoOldLeaveTouchesIt() throws {
        let w = World(pcSeed: pcSeed), store = MemoryStore()
        let leaving = gone(w, store)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        w.relay.addPc(w.pc)
        let joined = try joinAgain(w)
        XCTAssertNotEqual(Leaving.key(joined), key(phoneSeed), "every pairing makes its own key")
        XCTAssertEqual(leaving.joined(joined), [key(phoneSeed)])
        XCTAssertEqual(leaving.wishes.count, 0)
        XCTAssertEqual(leaving.unfinished.map { $0.key }, [])
        XCTAssertNil(store.get("leaving"))
        teller.tryNow()
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertEqual(leaves(w).count, 0, "nobody hears the withdrawn wish")
        let old = leave(by: pcSeed, keys: [phoneSeed]), pins = joined.pcs.map { $0.publicKey }
        XCTAssertTrue(Proofs.leaves(old, own: key(phoneSeed), pins: pins))
        XCTAssertFalse(Proofs.leaves(old, own: Leaving.key(joined), pins: pins), "a leave carried from before names the old key only")
    }

    func testAnotherCompanyWithdrawsNothing() {
        let w = World(pcSeed: pcSeed), other = World(pcSeed: pcSeed), store = MemoryStore() // the same PC key in both: the company decides
        let leaving = gone(w, store)
        XCTAssertEqual(leaving.joined(paired(other, seed: Bytes(repeating: 0x0a, count: 32))), [])
        XCTAssertEqual(leaving.wishes.count, 1)
    }

    func testAWishFromBeforeCompaniesHadAKeyGoesByThePcThatAnswered() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), it = paired(w), new = paired(w, seed: Bytes(repeating: 0x0a, count: 32))
        let leaving = gone(w, store, Paired(relay: it.relay, seed: it.seed, deviceId: it.deviceId, pcs: it.pcs))
        func joined(by: String?) -> Paired { Paired(relay: new.relay, seed: new.seed, deviceId: new.deviceId, pcs: new.pcs, company: new.company, by: by) }
        XCTAssertEqual(leaving.joined(joined(by: w.laptop.fingerprint)), [], "a PC the grant only lists proves nothing")
        XCTAssertEqual(leaving.joined(joined(by: nil)), [])
        XCTAssertEqual(leaving.wishes.count, 1)
        XCTAssertEqual(leaving.joined(joined(by: w.pc.fingerprint)), [key(phoneSeed)])
        XCTAssertEqual(leaving.wishes.count, 0)
    }

    func testAnOlderPcRefusesTheTimeAndTheWishStaysUntilItIsUpdated() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), asked = Locked(0)
        let leaving = gone(w, store)
        w.pc.onPeer = { peer, _ in
            let calls = peer.onMessage
            peer.onMessage = { message in
                guard message["method"] as? String == LeaveTeller.method, let id = message["id"] else { calls?(message); return }
                asked.with { $0 += 1 }
                peer.send(["id": id, "error": ["code": "bad_request", "message": "Unknown parameter at."] as JSONObject])
            }
        }
        w.relay.addPc(w.pc)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "asked") { asked.value > 0 }
        Thread.sleep(forTimeInterval: 1)
        XCTAssertEqual(asked.value, 1, "a refusal is not asked again in a loop")
        XCTAssertEqual(leaving.wishes.map { $0.at }, [wished])
        w.relay.removePcOnline(w.pc) // it installs its update
        w.relay.closeTunnels()
        takesIt(w.pc)
        w.relay.pcCameOnline(w.pc)
        teller.tryNow()
        eventually(15, "told after the update") { leaving.wishes.isEmpty }
        XCTAssertEqual(leaves(w).map { $0["at"] as? Double }, [Double(wished)])
    }

    func testAPcThatSaysItEndsTheWish() {
        let w = World(pcSeed: pcSeed), store = MemoryStore()
        let leaving = gone(w, store)
        says(w.pc, [["t": "left"]], thenCloses: true)
        w.relay.addPc(w.pc)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "wiped") { store.get("leaving") == nil }
    }

    /// Ends the handshake where a real PC ends it for a phone it has removed: after the hello.
    private final class Refuser: PipeListener {
        let pipe: LinkPipe
        init(_ pipe: LinkPipe) { self.pipe = pipe }
        func message(_ data: Bytes, text: Bool) { pipe.close() }
        func closed() {}
    }

    func testAWishEveryPcTurnedAwayRestsForADayAndIsKept() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), refusers = Locked([Refuser]())
        let leaving = gone(w, store)
        w.pc.onPeer = { peer, _ in
            let refuser = Refuser(peer.pipe)
            refusers.with { $0.append(refuser) }
            peer.pipe.listen(refuser)
        }
        w.relay.addPc(w.pc)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "one refusal counted") { (store.get("leaving") ?? "").contains("\"n\":1") }
        eventually(10, "tried again") { teller.tryNow(); return refusers.value.count > 1 }
        XCTAssertEqual(leaving.wishes.count, 1, "one refusal, however often it is repeated at once, is no proof")
        teller.stop(key(phoneSeed))

        let start = Clock.nowMs() + 2 * Leaving.refusalApartMs
        XCTAssertFalse(leaving.turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: start))
        XCTAssertFalse(Leaving(store: store).turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: start + Leaving.refusalApartMs - 1), "too soon after the last")
        XCTAssertTrue(Leaving(store: store).turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: start + Leaving.refusalApartMs), "the third")
        let rested = Leaving(store: store), third = start + Leaving.refusalApartMs
        XCTAssertEqual(rested.wishes.count, 1, "a wish goes when a PC took it, never because one turned the phone away")
        XCTAssertTrue(rested.rests(key(phoneSeed), now: third + Leaving.restMs - 1))
        XCTAssertFalse(rested.rests(key(phoneSeed), now: third + Leaving.restMs), "then it is told again")
        XCTAssertTrue(rested.turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: third + Leaving.restMs), "and rests again when turned away again")
    }

    func testARestingWishMakesNoConnectionAndIsToldTheDayAfter() {
        for passed in [0, Leaving.restMs] { // since the third refusal
            let w = World(pcSeed: pcSeed), store = MemoryStore(), leaving = gone(w, store), last = Clock.nowMs() - passed
            takesIt(w.pc)
            w.relay.addPc(w.pc)
            for n in 0..<3 { XCTAssertEqual(leaving.turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: last - Int64(2 - n) * Leaving.refusalApartMs), n == 2) }
            let teller = LeaveTeller(leaving: leaving, connector: w.relay)
            defer { teller.stop(key(phoneSeed)) }
            teller.tryNow()
            if passed == 0 {
                Thread.sleep(forTimeInterval: 0.5)
                XCTAssertEqual(w.relay.connects, 0)
                XCTAssertEqual(leaving.wishes.count, 1)
            } else {
                eventually(10, "told") { leaving.wishes.isEmpty }
                XCTAssertEqual(leaves(w).map { $0["at"] as? Double }, [Double(wished)])
            }
        }
    }

    func testOnePcsRefusalsNeverRestAWishWhileAnotherPcIsKnown() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), it = paired(w)
        let leaving = gone(w, store, it.withPcs(Paired.pcsOf([w.pc.attachRow, w.laptop.attachRow] as [Any])))
        let start = Clock.nowMs(), own = key(phoneSeed)
        for n in 0..<5 { XCTAssertFalse(leaving.turnedAway(own, by: w.pc.fingerprint, now: start + Int64(n) * Leaving.refusalApartMs), "the laptop has not said it") }
        for n in 0..<5 { XCTAssertFalse(leaving.turnedAway(own, by: "someone else", now: start + Int64(n) * Leaving.refusalApartMs)) }
        for n in 0..<3 { XCTAssertEqual(leaving.turnedAway(own, by: w.laptop.fingerprint, now: start + Int64(5 + n) * Leaving.refusalApartMs), n == 2) }
    }

    func testAWishNoPcTookInAYearEnds() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), leaving = gone(w, store)
        XCTAssertEqual(leaving.tidy(now: wished + Leaving.keepMs), [])
        XCTAssertEqual(leaving.tidy(now: wished + Leaving.keepMs + 1), [key(phoneSeed)])
        XCTAssertNil(store.get("leaving"))
    }

    // MARK: this phone alone

    private func forgets(_ w: World) -> [JSONObject] { w.relay.frameSides.flatMap { $0.calls(UseLink.forgetMethod) } }

    func testAGoodbyeOfThisPhoneAloneIsKeptAndToldLater() throws {
        let w = World(pcSeed: pcSeed), store = MemoryStore()
        XCTAssertEqual(gone(w, store, alone: true).wishes.map { $0.alone }, [true])
        let leaving = Leaving(store: store) // the next start
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "waiting at the meeting server") { w.relay.helloCount == 1 }
        w.relay.pcCameOnline(w.pc)
        eventually(10, "told") { leaving.wishes.isEmpty }
        XCTAssertEqual(leaves(w).count, 0, "the person stays on the other devices")
        let gone = try XCTUnwrap(forgets(w).first?["gone"] as? JSONObject)
        XCTAssertEqual(forgets(w).count, 1)
        XCTAssertEqual(Json.str(gone, "ref"), "dev_phone")
        XCTAssertEqual(Json.str(gone, "key"), key(phoneSeed))
        XCTAssertEqual(gone["at"] as? Double, Double(wished))
        XCTAssertTrue(Crypto.verify(publicKey: Crypto.ed25519Public(seed: phoneSeed), message: Crypto.utf8("wf-gone-v1|dev_phone|\(key(phoneSeed))|\(wished)"), signature: Crypto.fromB64url(Json.str(gone, "sig")!)))
        XCTAssertNil(store.get("leaving"), "nothing of the pairing is left")
    }

    func testAnOlderPcIsAskedToForgetThisPhoneWithoutTheGoodbye() {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), leaving = gone(w, store, alone: true)
        w.pc.onPeer = { _, frames in frames.answers[UseLink.forgetMethod] = { params in params.isEmpty ? ["ok": true] as JSONObject : nil } }
        w.relay.addPc(w.pc)
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "told") { leaving.wishes.isEmpty }
        XCTAssertEqual(forgets(w).map { $0.count }, [1, 0])
    }

    /// The old key goes, the new one stays: the late goodbye names the old one only, and is told although the company is back.
    func testACompanyAddedAgainIsNotTakenAwayByALateGoodbye() throws {
        let w = World(pcSeed: pcSeed), store = MemoryStore(), leaving = gone(w, store, alone: true)
        w.relay.addPc(w.pc)
        let joined = try joinAgain(w)
        XCTAssertEqual(leaving.joined(joined), [])
        let teller = LeaveTeller(leaving: leaving, connector: w.relay)
        teller.tryNow()
        eventually(10, "told") { leaving.wishes.isEmpty }
        XCTAssertEqual(forgets(w).map { ($0["gone"] as? JSONObject).flatMap { Json.str($0, "key") } }, [key(phoneSeed)])
        XCTAssertNotEqual(Leaving.key(joined), key(phoneSeed))
    }

    func testAPairingWithoutACompanyKeyHasNoGoodbyeAndAnOldWishStillReads() {
        let w = World(pcSeed: pcSeed), it = paired(w)
        XCTAssertNil(Leaving.gone(Paired(relay: it.relay, seed: it.seed, deviceId: it.deviceId, pcs: it.pcs), at: wished))
        let store = MemoryStore()
        store.put("leaving", Json.write([["key": key(phoneSeed), "at": Double(wished), "relay": it.relay, "seed": it.seed, "deviceId": "dev_phone", "refusals": 2.0, "refusedAt": 1.0,
                                          "pcs": [w.pc.attachRow] as [Any]] as JSONObject] as [Any]))
        let leaving = Leaving(store: store)
        XCTAssertEqual(leaving.wishes.map { $0.alone }, [false])
        XCTAssertFalse(leaving.turnedAway(key(phoneSeed), by: w.pc.fingerprint, now: Clock.nowMs()), "it counts per PC from now on")
    }

    func testAPhoneThatMayNotAskTheAiMayStillLeave() {
        XCTAssertTrue(AiConsent.free.contains(LeaveTeller.method))
    }
}
