// Owns: which of the two ways of joining a company has it, what the phone shows meanwhile, and the sentence when neither did
// (PairLanes), with a played new way and the played older PC behind the played meeting server (TestSupport). Scenes as in Android's
// PairLanesTest.java; join codes are not in this app yet.
// Never: the ceremony over the public relays itself (PairCeremonyTests).
import Foundation
import XCTest
@testable import AutarkCore

private let pcSeed = Bytes(repeating: 0x22, count: 32)
private let pcPub = Crypto.ed25519Public(seed: pcSeed)
private let pcKey = Crypto.b64url(pcPub)
private let session = Bytes(repeating: 5, count: 32), number = Bytes(repeating: 6, count: 16)

/// The new way's other side.
private final class Played: PairAsking {
    let q = "q1", rk = "rk1"
    private let state = Locked<(places: [String], me: Find.Rules.Me?, about: Find.Fields?, app: FindAsks?, stopped: Bool)>(([], nil, nil, nil, false))
    var places: [String] { state.value.places }
    var me: Find.Rules.Me? { state.value.me }
    var about: Find.Fields? { state.value.about }
    var app: FindAsks? { state.value.app }
    var stopped: Bool { state.value.stopped }

    func begins(_ places: [String], _ me: Find.Rules.Me, _ about: Find.Fields, _ app: FindAsks) { state.value = (places, me, about, app, false) }
    func stop() { state.with { $0.stopped = true } }
}

/// One pairing on its own thread, as the app runs it.
private final class Run {
    let relay = FakeRelay(), door = Played()
    let pairing = Pairing(limitMs: 30_000)
    let pc: FakeRelay.Pc
    let shown = Locked<[PairShow]>([])
    /// What the older way shows or asks for; nil: the other device's digits are typed here.
    let codes = Locked<[String?]>([])
    let done = Locked<(paired: Paired?, why: String?)?>(nil)
    let lanes = Locked<PairLanes?>(nil)
    let word = Locked("")
    let asked = Locked(false)
    var answersWho = true
    var have: [String] = []
    var hearFirstMs = 150

    init(_ company: FakeCompany, types: Bool = false) {
        pc = FakeRelay.Pc(seed: pcSeed, company: company)
        pc.remote.types = types
        // The app's own pace with the server is not what these tests are about.
        let now = Locked<Int64>(0)
        pairing.discoveryClock = { now.value }
        pairing.discoverySleep = { ms in now.with { $0 += ms } }
        pairing.shows = { [shown] show in shown.with { $0.append(show) } }
    }

    func online() { relay.addPc(pc) }

    /// `company` with `back`: a phone that was in that company before.
    func join(_ digits: String, qr: String? = nil, company: String? = nil, back: ((_ pub: String) -> JSONObject?)? = nil) {
        pairing.whoJoins = { [weak self] _ in
            guard let self = self else { return }
            self.asked.value = true
            if self.answersWho { self.pairing.joins(Joiner(name: "Isa", fresh: true)) }
        }
        let ask = PairLanes.Ask(relay: "wss://relay.test/autark", digits: digits, company: company, qr: nil, name: "iPhone", person: nil, have: have, mark: nil, connector: relay)
        spawn("test-pair") { [self] in
            do {
                let paired = try PhonePairing.pair(ask, qr: qr, back: back, pairing: pairing, door: { [door] _, at, me, about, app in
                    door.begins(at, me, about, app)
                    return door
                }, set: {
                    $0.hearFirstMs = hearFirstMs
                    $0.againMs = 300
                    $0.soonMs = 900
                    lanes.value = $0
                }, codes: { code, _, _, _ in self.codes.with { $0.append(code) } })
                done.value = (paired, nil)
            } catch { done.value = (nil, (error as? AutarkError)?.message ?? "\(error)") }
        }
    }

    var four: String { lanes.value?.four ?? "none" }
    var paired: Paired? { done.value?.paired }
    var why: String? { done.value?.why }

    func begun(line: UInt = #line) { eventually(5, "the new way began", line: line) { door.app != nil && (lanes.value?.four == nil || !shown.value.isEmpty) } }
    func ends(line: UInt = #line) { eventually(8, "it is over", line: line) { done.value != nil } }
    /// The newer way's digits and the older PC's stand there, and that PC waits.
    func bothWait(line: UInt = #line) { eventually(5, "both wait", line: line) { shown.value.count == 2 && pc.remote.waits > 0 } }

    func found(_ company: FakeCompany) { door.app?.found(met(company)) }

    private func met(_ company: FakeCompany) -> Find.Rules.Met { Find.Rules.Met(id: company.pub, key: pcKey, session: session, join: "join", q: number) }

    /// The PC's last word, with the grant of `granted`, after `company` proved itself.
    func keep(_ company: FakeCompany, grant granted: FakeCompany? = nil) {
        let given = (granted ?? company).grant(phonePub: door.me?.key ?? "", phoneId: "dev_phone0000000000001", device: 9, user: 1, by: pcKey, devices: [])
        let sealed = Proofs.sealGrant(sessionKey: session, transcript: number, json: Json.write(given))
        let dev: JSONObject = ["id": "dev_pc0000000001", "name": "Office PC", "kind": "pc", "pub": pcKey]
        door.app?.keep(Find.Fields(("grant", .text(sealed)), ("dev", Find.Value(any: dev))), met(company),
                       Find.Asker.Kept(yes: { [word] _ in word.with { $0 += "yes" } }, no: { [word] in word.with { $0 += "no" } }))
    }

    func over() {
        pairing.cancel()
        eventually(8, "its thread ends") { done.value != nil }
    }
}

final class PairLanesTests: XCTestCase {
    /// Two companies with one number: `other` is the one nobody meant.
    private let own = SameNumber.first(), other = SameNumber.second()
    private var runs: [Run] = []

    override func tearDown() {
        for run in runs { run.over() }
        runs = []
    }

    /// Not named run(): that is XCTestCase's own on Apple's platforms.
    private func pairing(_ types: Bool = false, online: Bool = false) -> Run {
        let run = Run(own, types: types)
        runs.append(run)
        if online { run.online() }
        return run
    }

    private func olderDigits(_ run: Run) -> String { run.pc.remote.code + run.four }

    func testByNumber() throws {
        let run = self.pairing()
        run.join(own.companyId)
        run.begun()
        XCTAssertEqual(run.shown.value, [.digits(run.four)])
        let dev = try XCTUnwrap(run.door.about?["dev"]?.object)
        XCTAssertEqual(dev["pub"]?.text, run.door.me?.key)
        XCTAssertEqual(dev["kind"]?.text, "phone")
        XCTAssertEqual(dev["name"]?.text, "iPhone")
        XCTAssertEqual(run.door.about?["name"]?.text, "Isa")
        run.found(own)
        eventually(5, "the digits were right") { run.shown.value.last == .right(scanned: false) }
        run.keep(own)
        run.ends()
        let paired = try XCTUnwrap(run.paired, run.why ?? "")
        XCTAssertEqual(paired.company?.companyPub, own.pub)
        XCTAssertEqual(paired.by, Crypto.fingerprint(pcPub))
        XCTAssertEqual(paired.pcs.map { $0.publicKey }, [pcKey])
        XCTAssertEqual(paired.deviceId, "dev_phone0000000000001")
        XCTAssertEqual(paired.seed, Crypto.b64url(run.lanes.value?.seed ?? []))
        XCTAssertEqual(run.word.value, "", "the PC waits until the company is stored")
        run.pairing.stored(true)
        run.pairing.stored(false)
        XCTAssertEqual(run.word.value, "yes", "once")
    }

    func testWithoutOurServer() {
        let run = self.pairing()
        run.relay.down = true
        run.join(own.companyId)
        run.begun()
        run.found(own)
        run.keep(own)
        run.ends()
        XCTAssertNotNil(run.paired, run.why ?? "")
        XCTAssertEqual(run.shown.value, [.digits(run.four), .right(scanned: false)])
    }

    /// Coming back asks our server alone first. One that takes no more searches ends only its own way, not the joining.
    func testComingBackWhileOurServerIsLimited() {
        let run = self.pairing(online: true)
        run.relay.limitsFinds = true
        run.join(own.companyId, company: own.pub, back: { ["key": $0] })
        run.begun()
        XCTAssertEqual(run.relay.finds.first.flatMap { Json.str($0, "company") }, own.pub, "our server was asked first, for this company")
        run.found(own)
        run.keep(own)
        run.ends()
        XCTAssertEqual(run.paired?.company?.companyPub, own.pub, run.why ?? "")
        XCTAssertEqual(run.shown.value, [.digits(run.four), .right(scanned: false)])
    }

    private var qr: String {
        Find.Qr(want: .company, fingerprint: Crypto.sha256(pcPub), value: Bytes(repeating: 7, count: 16), at: ["192.168.1.2:47900"])!.text
    }

    func testByQrCode() {
        let run = self.pairing(online: true)
        run.join("", qr: qr)
        run.begun()
        XCTAssertEqual(run.door.places, ["192.168.1.2:47900"])
        XCTAssertEqual(run.shown.value, [], "no digits with a code")
        run.found(own)
        run.keep(own)
        run.ends()
        XCTAssertNotNil(run.paired, run.why ?? "")
        XCTAssertEqual(run.shown.value, [.right(scanned: true)])
        XCTAssertEqual(run.relay.connects, 0, "our server has no part in it")

        let alone = self.pairing()
        alone.join("", qr: qr)
        alone.ends()
        XCTAssertEqual(alone.why, PairLanes.noQrDevice)
        XCTAssertTrue(alone.door.stopped)

        let ended = self.pairing()
        ended.join("", qr: qr)
        ended.begun()
        ended.door.app?.end("ended")
        ended.ends()
        XCTAssertEqual(ended.why, PairLanes.codeOver)
    }

    /// A phone without the public relays cannot read where such a code leads.
    func testAQrCodeNeedsTheRelays() {
        let ask = PairLanes.Ask(relay: "wss://relay.test/autark", digits: "", company: nil, qr: nil, name: "iPhone", person: nil, have: [], mark: nil, connector: FakeRelay())
        XCTAssertThrowsError(try PhonePairing.pair(ask, qr: qr, pairing: Pairing(), door: nil, codes: { _, _, _, _ in })) { XCTAssertEqual(($0 as? AutarkError)?.message, PairLanes.noQrDevice) }
        XCTAssertThrowsError(try PhonePairing.pair(ask, qr: String(qr.dropLast(3)), pairing: Pairing(), door: nil, codes: { _, _, _, _ in })) { XCTAssertEqual($0 as? AutarkError, ConnectionAddress.incomplete) }
    }

    /// A PC before the public relays: its eight digits stand beside the four, and typing them there is enough.
    func testAnOlderPc() {
        let run = self.pairing(true, online: true)
        run.join(own.companyId)
        run.bothWait()
        XCTAssertEqual(Set(run.shown.value.map { "\($0)" }), Set([PairShow.digits(run.four), .older(olderDigits(run))].map { "\($0)" }))
        XCTAssertEqual(run.pc.remote.ask2, "q1|rk1", "a PC that hears both shows one")
        XCTAssertEqual(run.pc.remote.joins, "new Isa", "asked once for both ways")
        XCTAssertTrue(run.pc.remote.typedThere(olderDigits(run)))
        run.ends()
        XCTAssertEqual(run.paired?.deviceId, "dev_phoneaccepted0001", run.why ?? "")
        XCTAssertTrue(run.door.stopped)
        run.pairing.stored(true)
        XCTAssertEqual(run.word.value, "")
    }

    /// An even older one shows four digits of its own, and they are typed here.
    func testTheOldestPc() {
        let run = self.pairing(online: true)
        run.join(own.companyId)
        eventually(5, "it asks for the other device's digits") { run.codes.value.contains { $0 == nil } }
        XCTAssertTrue(run.shown.value.contains(.digits(run.four)), "the four of the newer version stand there too")
        XCTAssertEqual(run.pairing.typed(run.pc.remote.code), .same)
        run.pc.remote.decision.complete(true)
        run.ends()
        XCTAssertNotNil(run.paired, run.why ?? "")

        let newer = self.pairing(online: true)
        newer.join(own.companyId)
        eventually(5, "it asks for the other device's digits") { newer.codes.value.contains { $0 == nil } }
        newer.found(own) // meanwhile the four were typed on a newer PC
        newer.keep(own)
        newer.ends()
        XCTAssertNotNil(newer.paired, newer.why ?? "")
        let late = newer.pairing.typed(newer.pc.remote.code)
        XCTAssertTrue(late == nil || late == .over, "the question for the older one is over")
    }

    func testTheNewWayIsFirst() {
        let run = self.pairing(true, online: true)
        run.join(own.companyId)
        run.bothWait()
        let eight = olderDigits(run)
        run.found(own)
        eventually(5, "the older one stops showing it") { run.pc.remote.wasCancelled }
        run.pc.remote.typedThere(eight) // too late
        run.keep(own)
        run.ends()
        XCTAssertEqual(run.paired?.deviceId, "dev_phone0000000000001", run.why ?? "")
        run.pairing.stored(true)
        XCTAssertEqual(run.word.value, "yes")
    }

    func testTheOldWayIsFirst() {
        let run = self.pairing(true, online: true)
        run.join(own.companyId)
        run.bothWait()
        run.pc.remote.typedThere(olderDigits(run))
        run.ends()
        XCTAssertEqual(run.paired?.deviceId, "dev_phoneaccepted0001", run.why ?? "")
        XCTAssertTrue(run.door.stopped)
        run.found(own)
        run.keep(own)
        run.pairing.stored(true)
        XCTAssertEqual(run.word.value, "no", "this phone joins once")
    }

    func testDeclined() {
        let run = self.pairing(true, online: true)
        run.join(own.companyId)
        run.bothWait()
        run.door.app?.end("declined")
        run.ends()
        XCTAssertEqual(run.why, PairLanes.declined)
        eventually(5, "the older one stops showing it") { run.pc.remote.wasCancelled }

        let older = self.pairing(true, online: true)
        older.join(own.companyId)
        older.bothWait()
        older.pc.remote.decision.complete(false)
        older.ends()
        XCTAssertNil(older.paired)
        XCTAssertTrue([RemotePair.notAccepted, older.pc.remote.declineReason].contains(older.why), older.why ?? "")
        XCTAssertTrue(older.door.stopped)
    }

    func testWrongDigitsAndNobody() {
        let wrong = self.pairing()
        wrong.join(own.companyId)
        wrong.begun()
        wrong.door.app?.end("wrong")
        wrong.ends()
        XCTAssertEqual(wrong.why, PairLanes.wrongDigits)

        let nobody = self.pairing()
        nobody.join(own.companyId)
        nobody.begun()
        Thread.sleep(forTimeInterval: 0.7)
        XCTAssertNil(nobody.done.value, "our server knows nobody, and the relays still ask")
        XCTAssertEqual(nobody.shown.value.count, 1)
        nobody.door.app?.end("late")
        nobody.ends()
        XCTAssertEqual(nobody.why, PairLanes.nothing)

        let late = self.pairing()
        late.join(own.companyId)
        late.begun()
        late.found(own)
        late.door.app?.end("late")
        late.ends()
        XCTAssertEqual(late.why, PairLanes.notInTime)
    }

    func testAnOlderPcThatComesLater() {
        let run = self.pairing(true)
        run.join(own.companyId)
        run.begun()
        Thread.sleep(forTimeInterval: 0.4)
        run.online()
        run.bothWait()
        run.pc.remote.typedThere(olderDigits(run))
        run.ends()
        XCTAssertNotNil(run.paired, run.why ?? "")
    }

    func testCancelled() {
        let run = self.pairing(true, online: true)
        run.join(own.companyId)
        run.bothWait()
        run.pairing.cancel()
        run.ends()
        XCTAssertNil(run.paired)
        XCTAssertTrue(run.door.stopped)
        eventually(5, "the older PC hears it") { run.pc.remote.wasCancelled }

        let early = self.pairing() // left while the phone still asks who joins
        early.answersWho = false
        early.join(own.companyId)
        eventually(5, "it asks who joins") { early.asked.value }
        early.pairing.cancel()
        early.ends()
        XCTAssertNil(early.door.app, "nothing went out")
        XCTAssertEqual(early.shown.value, [])
    }

    func testACompanyThatIsHereAlready() {
        let run = self.pairing()
        run.have = [own.pub]
        run.join(own.companyId)
        run.begun()
        run.found(own)
        run.ends()
        XCTAssertEqual(run.why, PairLanes.here)
        XCTAssertTrue(run.door.stopped)
    }

    /// Another company with the same nine digits, or a device that gives another company than it proved.
    func testNotThisCompany() {
        let run = self.pairing()
        run.join(own.companyId)
        run.begun()
        run.found(own)
        run.keep(own, grant: other)
        run.ends()
        XCTAssertNil(run.paired)
        XCTAssertEqual(run.why, PairLanes.unreadable)
        XCTAssertEqual(run.word.value, "no", "and that device takes it back")

        let elsewhere = self.pairing()
        elsewhere.join(FakeCompany(seed: Bytes(repeating: 0xc1, count: 32)).companyId)
        elsewhere.begun()
        elsewhere.found(own)
        elsewhere.keep(own)
        elsewhere.ends()
        XCTAssertNil(elsewhere.paired, "not the number that was asked for")
        XCTAssertEqual(elsewhere.word.value, "no")
    }

    /// Nine digits can be an older My ID: only our server knows it, and no company is asked for.
    func testAnOlderMyId() {
        let run = self.pairing(true, online: true)
        run.hearFirstMs = 5_000
        run.join(own.personalId(1))
        eventually(5, "its eight digits show") { run.codes.value.contains { $0?.count == 8 } }
        XCTAssertNil(run.door.app, "the new way stays out of it")
        XCTAssertEqual(run.shown.value, [])
        run.pc.remote.typedThere(run.codes.value.compactMap { $0 }.last ?? "")
        run.ends()
        XCTAssertNotNil(run.paired, run.why ?? "")
    }

    /// The camera and the field take such a code; one for two people or two devices is none for a company.
    func testTheFieldTakesAQrCode() throws {
        XCTAssertEqual(try ConnectionAddress.code(qr), PairCode(digits: "", qr: qr))
        XCTAssertEqual(try ConnectionAddress.scanned(qr), PairCode(digits: "", qr: qr))
        XCTAssertEqual(try ConnectionAddress.fromLink(qr)?.qr, qr)
        XCTAssertThrowsError(try ConnectionAddress.code(String(qr.dropLast(3))))
    }
}
