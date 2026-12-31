// Owns: which company a pairing takes, played with two made-up companies that have one Company ID (TestSupport's SameNumber): with the
// company's key only its devices are asked and the phone shows four digits; with nine digits alone it shows eight, and only one device is
// asked; a link another app opened names the company for the search, and the rest goes as with digits alone; an older device (no `types`) shows its own code, which the person types here first (Pairing.typed: an early acceptance waits over
// there, three tries, an end time, a lost socket in between) – RelayLink.find, PhonePairing, RemotePair's look at the company of the
// answer and PairRun's lines together, against the stand-ins of TestSupport.
// Never: the number or the key of a real company.
import XCTest
@testable import AutarkCore

final class PairCompanyTests: XCTestCase {
    private let first = SameNumber.first(), second = SameNumber.second()

    private struct Run {
        let pairing: Pairing
        /// What the phone was given to show, in order; nil is the question.
        let codes: Locked<[String?]>
        /// Beside every one of them: the person types it on the other device.
        let there: Locked<[Bool]>
        let done: Future<Paired>
    }

    private func pc(_ byte: UInt8, _ company: FakeCompany?) -> FakeRelay.Pc { FakeRelay.Pc(seed: Bytes(repeating: byte, count: 32), company: company) }

    private func start(_ relay: FakeRelay, company: String? = nil, opened: Bool = false, pairing: Pairing = Pairing(), back: ((String) -> JSONObject?)? = nil) -> Run {
        let run = Run(pairing: pairing, codes: Locked<[String?]>([]), there: Locked([Bool]()), done: Future<Paired>())
        spawn("pair-test") {
            do {
                run.done.complete(try PhonePairing.pair(relay: "wss://relay.test/autark", code: SameNumber.digits, company: company, opened: opened, name: "x", pairing: pairing, connector: relay, back: back,
                                                        codes: { code, _, _, there in run.there.with { $0.append(there) }; run.codes.with { $0.append(code) } }))
            } catch { run.done.fail(error) }
        }
        return run
    }

    /// Why the pairing gave nothing; nil when it gave a company.
    private func reason(_ run: Run) -> String? {
        do { _ = try run.done.get(timeout: 15); return nil } catch { return (error as? AutarkError)?.message ?? "\(error)" }
    }

    // MARK: the company's key is known

    func testWithTheKeyOnlyADeviceOfThatCompanyIsAsked() throws {
        XCTAssertEqual([first.companyId, second.companyId], [SameNumber.digits, SameNumber.digits])
        XCTAssertNotEqual(first.pub, second.pub)
        for wanted in [first, second] { // the server lists both devices: once the wanted one is the first of them, once the second
            let relay = FakeRelay(), a = pc(0x22, first), b = pc(0x23, second)
            let mine = wanted === first ? a : b, other = wanted === first ? b : a
            for device in [a, b] { relay.addPc(device); device.remote.decision.complete(true) }
            let run = start(relay, company: wanted.pub)
            let paired = try run.done.get(timeout: 15)
            XCTAssertEqual(paired.company?.companyPub, wanted.pub)
            XCTAssertEqual(paired.by, mine.fingerprint)
            XCTAssertEqual(paired.pcs.map { $0.fingerprint }, [mine.fingerprint])
            XCTAssertEqual(run.codes.value, [mine.remote.code], "shown at once, nothing to type")
            XCTAssertNil(run.pairing.typed(mine.remote.code), "nothing was asked")
            XCTAssertNil(other.remote.phoneDeviceIdSeen.value, "the other company's device hears nothing")
            XCTAssertEqual(relay.finds.compactMap { Json.str($0, "company") }, [wanted.pub])
            XCTAssertEqual(Set(relay.finds.dropFirst().compactMap { Json.str($0, "fp") }), [mine.fingerprint])
        }
    }

    /// The first tries of a join get lost on the way: the person sees no error, and the PC hears one request.
    func testAJoinGetsInThoughTheFirstTriesAreLost() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.decision.complete(true)
        relay.lostDials.value = 2
        let run = start(relay, company: first.pub)
        XCTAssertEqual(try run.done.get(timeout: 15).by, mine.fingerprint)
        XCTAssertEqual(run.codes.value, [mine.remote.code])
        XCTAssertEqual(mine.remote.cancels, 0)
        XCTAssertEqual(relay.helloCount, 1, "the same connection to the meeting server")
    }

    func testWithTheKeyAnotherCompanysDeviceIsNoAnswer() {
        let relay = FakeRelay(), other = pc(0x23, second)
        relay.addPc(other)
        let run = start(relay, company: first.pub)
        XCTAssertEqual(reason(run), PhonePairing.notFound)
        XCTAssertEqual(run.codes.value, [])
        XCTAssertNil(other.remote.phoneDeviceIdSeen.value)
    }

    func testAnAnswerWithAnotherCompanyAddsNothing() throws {
        for (key, opened, types) in [(first.pub, false, false), (first.pub, false, true), (first.pub, true, false), (first.pub, true, true), (nil, false, false), (nil, false, true)] as [(String?, Bool, Bool)] {
            let what = (key == nil ? "digits alone" : opened ? "an opened link" : "with the key") + (types ? ", typed there" : ", an older device")
            let relay = FakeRelay(), mine = pc(0x22, first)
            relay.addPc(mine)
            mine.remote.types = types
            mine.remote.grantCompany = second
            if !types { mine.remote.decision.complete(true) }
            let run = start(relay, company: key, opened: opened)
            guard eventually(5, "asked: \(what)", { !run.codes.value.isEmpty }) else { continue }
            if types { XCTAssertTrue(mine.remote.typedThere(try XCTUnwrap(run.codes.value.first ?? nil)), what) }
            else if key == nil || opened { XCTAssertEqual(run.pairing.typed(mine.remote.code), .same, what) }
            XCTAssertEqual(reason(run), "The answer is from another company than the one you asked for. Nothing was added.", what)
            XCTAssertTrue(mine.remote.wasCancelled, "the other device hears that nothing came of it: \(what)")
        }
    }

    func testWithTheKeyThePersonTypesFourDigitsOnTheOtherDevice() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay, company: first.pub)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        XCTAssertEqual(run.codes.value, [mine.remote.code])
        XCTAssertEqual(run.there.value, [true])
        XCTAssertEqual(mine.remote.digits, [4])
        XCTAssertTrue(mine.remote.typedThere(mine.remote.code))
        XCTAssertEqual(try run.done.get(timeout: 10).company?.companyPub, first.pub)
        XCTAssertEqual(Set(mine.remote.provedWaits), [false], "nothing to prove: the key names the company")
    }

    func testWithTheKeyTheNextDeviceIsAskedWhenOneRefuses() throws {
        var told = [Int]()
        for turn in [0, 1] { // whichever the server lists first
            let relay = FakeRelay(), both = [pc(0x22, first), pc(0x23, first)]
            for device in both { relay.addPc(device); device.remote.types = true; device.remote.decision.complete(true) }
            both[turn].remote.refuses = "remote2"
            let run = start(relay, company: first.pub)
            XCTAssertEqual(try run.done.get(timeout: 15).by, both[1 - turn].fingerprint)
            XCTAssertEqual(both[1 - turn].remote.cancels, 0)
            told.append(both[turn].remote.cancels)
        }
        XCTAssertEqual(told.sorted(), [0, 1], "the one that was asked and refused is told, once; the other time it was not asked at all")
    }

    /** The second message fails and the link breaks as the phone takes its request back: that goes out once more over a fresh one. */
    func testARefusedSecondMessageEndsTheRequestThereOverAFreshLink() {
        for company in [first.pub, nil] {
            let relay = FakeRelay(), mine = pc(0x22, first)
            relay.addPc(mine)
            relay.losesCancels = 1
            mine.remote.types = true
            mine.remote.refuses = "remote2"
            XCTAssertNotNil(reason(start(relay, company: company)))
            eventually(10, "the other device hears it") { mine.remote.cancels == 1 }
            XCTAssertEqual(relay.losesCancels, 0)
            XCTAssertEqual(relay.helloCount, 2)
        }
    }

    // MARK: nine digits alone

    func testWithDigitsAloneThePhoneShowsEightAndNothingIsTypedHere() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let shown = try XCTUnwrap(run.codes.value.first ?? nil)
        XCTAssertEqual(shown.count, 8)
        XCTAssertEqual(String(shown.prefix(4)), mine.remote.code)
        XCTAssertEqual(run.there.value, [true])
        XCTAssertNil(run.pairing.typed(shown), "nothing is asked here")
        XCTAssertFalse(mine.remote.typedThere(mine.remote.code), "four digits are not enough there")
        XCTAssertFalse(run.done.isDone)
        XCTAssertTrue(mine.remote.typedThere(shown))
        let paired = try run.done.get(timeout: 10)
        XCTAssertEqual(paired.company?.companyPub, first.pub)
        XCTAssertEqual(paired.by, mine.fingerprint)
        XCTAssertEqual(run.codes.value, [shown], "one code from the beginning to the end")
        XCTAssertFalse(mine.remote.wasCancelled)
    }

    func testOtherLastDigitsAddNothingAndSaySo() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let shown = try XCTUnwrap(run.codes.value.first ?? nil), other = shown.suffix(4) == "0000" ? "0001" : "0000"
        XCTAssertTrue(mine.remote.typedThere(mine.remote.code + other), "that device cannot tell")
        XCTAssertEqual(reason(run), "The other device did not have the right code. Nothing was added here. Look in Settings › Devices on your other device and remove one you do not know. Then ask again. If it happens twice, a different device is answering: use the QR code.")
        XCTAssertTrue(mine.remote.wasCancelled)
        XCTAssertEqual(Set(mine.remote.abouts), [""], "nothing about this phone went out")
        XCTAssertEqual(Set(mine.remote.provedWaits), [false])
    }

    /// The link breaks just as this phone takes its request back: that goes out once more over a fresh one, and the person has the reason meanwhile.
    func testARequestThatFailsHereEndsThereOverAFreshLink() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        relay.losesCancels = 1
        mine.remote.types = true
        mine.remote.slip = .wrongMac
        let run = start(relay)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        XCTAssertTrue(mine.remote.typedThere(try XCTUnwrap(run.codes.value.first ?? nil)))
        XCTAssertEqual(reason(run), RemotePair.notThese)
        eventually(10, "the other device hears it") { mine.remote.cancels == 1 }
        XCTAssertEqual(relay.losesCancels, 0)
        XCTAssertEqual(relay.helloCount, 2)
    }

    func testTheMeetingServersOwnWordStandsInNoSentence() {
        let link = RelayLink(seed: Bytes(repeating: 0x11, count: 32), pins: [], connector: FakeRelay(), events: nil)
        for code in ["4821 1234", "type 4821", "failed"] {
            XCTAssertEqual(link.refusal(code), "The meeting server could not complete this. Try again in a moment.")
        }
    }

    func testTheEightDigitsOutliveALostSocket() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let before = relay.helloCount
        relay.killAllSockets()
        eventually(10, "registered again") { relay.helloCount > before }
        XCTAssertTrue(mine.remote.typedThere(try XCTUnwrap(run.codes.value.first ?? nil)))
        XCTAssertEqual(try run.done.get(timeout: 15).company?.companyPub, first.pub)
        XCTAssertEqual(run.codes.value.count, 1)
    }

    /// No way to the meeting server for longer than a few tries: the wait goes on once it is back.
    func testTheEightDigitsOutliveALongBreak() throws {
        let relay = FakeRelay(), mine = pc(0x22, first), pairing = Pairing()
        relay.addPc(mine)
        mine.remote.types = true
        pairing.lostPace = Again.Pace(first: 20, max: 60)
        let run = start(relay, pairing: pairing)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let before = relay.connects
        relay.down = true
        relay.killAllSockets()
        eventually(15, "it tries again and again") { relay.connects > before + 8 }
        XCTAssertFalse(run.done.isDone)
        relay.down = false
        XCTAssertTrue(mine.remote.typedThere(try XCTUnwrap(run.codes.value.first ?? nil)))
        XCTAssertEqual(try run.done.get(timeout: 15).company?.companyPub, first.pub)
        XCTAssertEqual(run.codes.value.count, 1)
        XCTAssertEqual(mine.remote.digits, [8], "the same request")
    }

    func testABreakInBetweenIsNotTheReasonWhenNobodyTypes() {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay, pairing: Pairing(limitMs: 3_000))
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let before = relay.helloCount
        relay.killAllSockets()
        eventually(10, "registered again") { relay.helloCount > before }
        XCTAssertEqual(reason(run), RemotePair.nobodyTyped)
        XCTAssertEqual(mine.remote.cancels, 1)
    }

    func testACancelDuringABreakReachesTheOtherDevice() {
        let relay = FakeRelay(), mine = pc(0x22, first), pairing = Pairing()
        relay.addPc(mine)
        mine.remote.types = true
        pairing.lostPace = Again.Pace(first: 60_000, max: 60_000)
        let run = start(relay, pairing: pairing)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let before = relay.connects
        relay.down = true
        relay.killAllSockets()
        eventually(10, "it tried again, and rests") { relay.connects > before }
        relay.down = false
        pairing.cancel()
        XCTAssertEqual(reason(run), "Cancelled.")
        eventually(5, "the other device hears it") { mine.remote.cancels == 1 }
    }

    func testWithDigitsAloneOnlyOneDeviceGetsARequest() {
        let relay = FakeRelay(), both = [pc(0x22, first), pc(0x23, first)]
        for device in both { relay.addPc(device); device.remote.types = true; device.remote.refuses = "remote2" }
        let run = start(relay)
        XCTAssertEqual(reason(run), "The other device refused the request. Try again, or use the QR code.")
        XCTAssertEqual(run.codes.value, [])
        let asked = both.filter { $0.remote.phoneDeviceIdSeen.value != nil }
        XCTAssertEqual(asked.count, 1, "the second one hears nothing")
        XCTAssertEqual(asked.map { $0.remote.cancels }, [1])
    }

    func testWithDigitsAloneADeviceThatAnswersNothingLeavesTheTurnToTheNext() throws {
        for turn in [0, 1] {
            let relay = FakeRelay(), both = [pc(0x22, first), pc(0x23, first)]
            for device in both { relay.addPc(device); device.remote.types = true }
            both[turn].remote.refuses = "remote1"
            let run = start(relay), asked = both[1 - turn]
            eventually(5, "the code shows") { !run.codes.value.isEmpty }
            XCTAssertTrue(asked.remote.typedThere(try XCTUnwrap(run.codes.value.first ?? nil)))
            XCTAssertEqual(try run.done.get(timeout: 10).by, asked.fingerprint)
        }
    }

    // MARK: a link another app opened

    func testWithAnOpenedLinkOnlyItsCompanyIsAskedAndThePhoneShowsEight() throws {
        for tells in [false, true] { // that others have the digits changes nothing: the key names the company
            let relay = FakeRelay(), mine = pc(0x22, first), other = pc(0x23, second)
            relay.addPc(other); relay.addPc(mine)
            relay.tellsSeveral = tells
            for device in [mine, other] { device.remote.types = true }
            let run = start(relay, company: first.pub, opened: true)
            eventually(5, "the code shows") { !run.codes.value.isEmpty }
            let shown = try XCTUnwrap(run.codes.value.first ?? nil)
            XCTAssertEqual(shown.count, 8)
            XCTAssertEqual(String(shown.prefix(4)), mine.remote.code)
            XCTAssertEqual(run.there.value, [true])
            XCTAssertFalse(mine.remote.typedThere(mine.remote.code), "four digits are not enough there")
            XCTAssertTrue(mine.remote.typedThere(shown))
            let paired = try run.done.get(timeout: 10)
            XCTAssertEqual(paired.company?.companyPub, first.pub)
            XCTAssertEqual(paired.by, mine.fingerprint)
            XCTAssertEqual(mine.remote.provedWaits.first, false)
            XCTAssertEqual(mine.remote.provedWaits.last, true, "it had the last four digits")
            XCTAssertEqual(mine.remote.abouts.first, "", "nothing about this phone before that")
            XCTAssertEqual(relay.finds.compactMap { Json.str($0, "company") }, [first.pub])
            XCTAssertEqual(Set(relay.finds.dropFirst().compactMap { Json.str($0, "fp") }), [mine.fingerprint])
            XCTAssertNil(other.remote.phoneDeviceIdSeen.value, "the other company's device hears nothing")
        }
    }

    func testWithAnOpenedLinkAnotherCompanysDeviceIsNoAnswer() {
        let relay = FakeRelay(), other = pc(0x23, second)
        relay.addPc(other)
        other.remote.types = true
        let run = start(relay, company: first.pub, opened: true)
        XCTAssertEqual(reason(run), PhonePairing.notFound)
        XCTAssertEqual(run.codes.value, [])
        XCTAssertNil(other.remote.phoneDeviceIdSeen.value)
    }

    func testWithAnOpenedLinkOtherLastDigitsAddNothing() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.types = true
        let run = start(relay, company: first.pub, opened: true)
        eventually(5, "the code shows") { !run.codes.value.isEmpty }
        let shown = try XCTUnwrap(run.codes.value.first ?? nil), other = shown.suffix(4) == "0000" ? "0001" : "0000"
        XCTAssertTrue(mine.remote.typedThere(mine.remote.code + other), "that device cannot tell")
        XCTAssertEqual(reason(run), RemotePair.notThese)
        XCTAssertTrue(mine.remote.wasCancelled)
        XCTAssertEqual(Set(mine.remote.abouts), [""], "nothing about this phone went out")
        XCTAssertEqual(Set(mine.remote.provedWaits), [false])
    }

    func testWithAnOpenedLinkOnlyOneDeviceGetsARequest() {
        let relay = FakeRelay(), both = [pc(0x22, first), pc(0x23, first)]
        for device in both { relay.addPc(device); device.remote.types = true; device.remote.refuses = "remote2" }
        let run = start(relay, company: first.pub, opened: true)
        XCTAssertEqual(reason(run), "The other device refused the request. Try again, or use the QR code.")
        XCTAssertEqual(both.filter { $0.remote.phoneDeviceIdSeen.value != nil }.count, 1, "the second one hears nothing")
    }

    func testWithAnOpenedLinkAnOlderDevicesCodeIsTypedHereFirst() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.decision.complete(true)
        let run = start(relay, company: first.pub, opened: true)
        eventually(5, "asked") { !run.codes.value.isEmpty }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(run.done.isDone, "it waits")
        XCTAssertEqual(mine.remote.waits, 0, "nobody asked for the answer yet")
        XCTAssertEqual(run.codes.value, [nil], "and the code itself is not given out")
        XCTAssertEqual(run.pairing.typed(mine.remote.code), .same)
        XCTAssertEqual(try run.done.get(timeout: 10).company?.companyPub, first.pub)
    }

    // MARK: nine digits alone, an older device

    func testDigitsOfTwoCompaniesAskForTheQrCode() {
        for (tells, guest) in [(false, false), (true, false), (true, true)] { // an older server sends the devices of both; a newer one says it, alone or with a device that has no certificate
            let relay = FakeRelay(), a = pc(0x22, first), b = pc(0x23, second), plain = pc(0x24, nil)
            relay.addPc(a); relay.addPc(b)
            if guest { relay.addPc(plain) }
            relay.tellsSeveral = tells
            let run = start(relay)
            XCTAssertEqual(reason(run), "Several companies have these digits. Scan the QR code instead.")
            XCTAssertEqual(run.codes.value, [])
            XCTAssertNil(a.remote.phoneDeviceIdSeen.value)
            XCTAssertNil(b.remote.phoneDeviceIdSeen.value)
            XCTAssertNil(plain.remote.phoneDeviceIdSeen.value)
        }
    }

    func testWithDigitsAloneAnEarlyAcceptanceWaitsForTheTypedCode() throws {
        let relay = FakeRelay(), mine = pc(0x22, first)
        relay.addPc(mine)
        mine.remote.decision.complete(true)
        let run = start(relay)
        eventually(5, "asked") { !run.codes.value.isEmpty }
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(run.done.isDone, "it waits")
        XCTAssertEqual(mine.remote.waits, 0, "nobody asked for the answer yet, nor said what else is on this phone")
        XCTAssertEqual(run.codes.value, [nil], "and the code itself is not given out")
        XCTAssertEqual(run.pairing.typed("12"), .wrong)
        let code = mine.remote.code
        XCTAssertEqual(run.pairing.typed(" \(code.prefix(2)) \(code.suffix(2))"), .same)
        XCTAssertEqual(run.codes.value, [nil, code])
        let paired = try run.done.get(timeout: 10)
        XCTAssertEqual(paired.company?.companyPub, first.pub)
        XCTAssertEqual(paired.by, mine.fingerprint)
        XCTAssertNil(run.pairing.typed(code), "asked and answered once")
        XCTAssertFalse(mine.remote.wasCancelled)
    }

    func testTheThirdWrongTryEndsTheRequestAndTheOtherDeviceHearsIt() {
        for (early, lost) in [(false, false), (true, false), (true, true)] { // before and after the person there accepted, and over a socket that broke meanwhile
            let relay = FakeRelay(), mine = pc(0x22, first)
            relay.addPc(mine)
            if early { mine.remote.decision.complete(true) }
            let run = start(relay)
            eventually(5, "asked") { !run.codes.value.isEmpty }
            if lost { relay.killAllSockets() }
            let code = mine.remote.code, other = code == "0000" ? "0001" : "0000"
            XCTAssertEqual(run.pairing.typed(other), .wrong)
            XCTAssertEqual(run.pairing.typed("123"), .wrong, "three digits are no try")
            XCTAssertEqual(run.pairing.typed(""), .wrong)
            XCTAssertEqual(run.pairing.typed(other), .wrong)
            XCTAssertEqual(run.pairing.typed(other), .over)
            XCTAssertNil(run.pairing.typed(code), "the right one comes too late")
            XCTAssertNotNil(reason(run), "nothing comes back")
            XCTAssertEqual(run.codes.value, [nil])
            XCTAssertTrue(mine.remote.wasCancelled)
            XCTAssertEqual(mine.remote.waits, 0, "the acceptance over there was never fetched")
        }
    }

    func testTheRequestEndsInTimeWithoutATypedCodeAndWithoutAnAcceptance() {
        for key in [nil, first.pub] as [String?] {
            let relay = FakeRelay(), mine = pc(0x22, first)
            relay.addPc(mine)
            if key == nil { mine.remote.decision.complete(true) }
            let run = start(relay, company: key, pairing: Pairing(limitMs: 1_500))
            XCTAssertEqual(reason(run), key == nil ? "The four digits were not entered in time. Try again." : "Nobody accepted it in time.")
            XCTAssertTrue(mine.remote.wasCancelled)
            XCTAssertNil(run.pairing.typed(mine.remote.code))
        }
    }

    /// The phone locks or another app is in front while the question stands: the same device is asked on, whoever else has the number by then.
    func testTheQuestionOutlivesALostSocket() throws {
        let relay = FakeRelay(), mine = pc(0x22, first), other = pc(0x23, second)
        relay.addPc(mine)
        let run = start(relay)
        eventually(5, "asked") { !run.codes.value.isEmpty }
        relay.addPc(other)
        relay.killAllSockets()
        XCTAssertEqual(run.pairing.typed(mine.remote.code), .same)
        mine.remote.decision.complete(true)
        XCTAssertEqual(try run.done.get(timeout: 15).company?.companyPub, first.pub)
        XCTAssertEqual(run.codes.value, [nil, mine.remote.code])
        XCTAssertEqual(Set(relay.finds.dropFirst().map { Json.str($0, "fp") ?? "" }), [mine.fingerprint])
        XCTAssertNil(other.remote.phoneDeviceIdSeen.value)
    }

    // MARK: coming back

    func testADeviceThatDoesNotTakeTheGoodbyeIsAskedOnceMoreAsByANewPhone() throws {
        let relay = FakeRelay(), mine = pc(0x22, first), keys = Locked([String]())
        relay.addPc(mine)
        mine.remote.takesNoGoodbye = true
        let run = start(relay, company: first.pub, back: { key in
            keys.with { $0.append(key) }
            return ["key": key]
        })
        eventually(10, "asked again") { run.codes.value.count == 2 }
        XCTAssertEqual(mine.remote.backs, [true, false])
        mine.remote.decision.complete(true)
        let paired = try run.done.get(timeout: 10)
        XCTAssertEqual(keys.value.count, 1)
        XCTAssertFalse(keys.value.contains(Leaving.key(paired)), "a new key for the new request")
        XCTAssertEqual(mine.remote.abouts.last, "", "nothing of the goodbye goes along")
    }

    // MARK: the search and the lines

    func testASearchNamesTheCompanyOrTheDeviceAndKeepsOnlyThat() throws {
        let relay = FakeRelay(), a = pc(0x22, first), b = pc(0x23, second), more = pc(0x24, second)
        for device in [a, b, more] { relay.addPc(device) }
        let link = RelayLink(seed: Bytes(repeating: 0x11, count: 32), pins: [], connector: relay, events: nil)
        try link.connect(url: "wss://relay.test/autark")
        defer { link.close() }
        XCTAssertEqual(Set(try link.find(code: SameNumber.digits, company: second.pub).map { $0.fingerprint }), [b.fingerprint, more.fingerprint])
        XCTAssertEqual(try link.find(code: SameNumber.digits, company: second.pub, device: more.fingerprint).map { $0.fingerprint }, [more.fingerprint])
        XCTAssertEqual(try link.find(code: SameNumber.digits, company: second.pub, device: a.fingerprint).count, 0)
        XCTAssertEqual(relay.finds.map { Set($0.keys).subtracting(["t", "id", "ref"]) }, [["company"], ["fp"], ["fp"]], "one more field at most")
        XCTAssertEqual(Json.str(relay.finds[0], "company"), second.pub)
        XCTAssertEqual(Json.str(relay.finds[1], "fp"), more.fingerprint)
    }

    func testTheLineWithTheCodeToTypeOnTheOtherDevice() throws {
        for (key, opened) in [(first.pub, false), (first.pub, true), (nil, false)] as [(String?, Bool)] {
            let eight = key == nil || opened
            let relay = FakeRelay(), mine = pc(0x22, first), waits = Locked([PairRun.Wait]()), done = Future<Paired>()
            relay.addPc(mine)
            mine.remote.types = true
            _ = PairRun.start(code: SameNumber.digits, company: key, opened: opened, name: "x", connector: relay, status: { wait in waits.with { $0.append(wait) } },
                              done: { paired, reason in if let paired = paired { done.complete(paired) } else { done.fail(AutarkError(reason ?? "")) } })
            eventually(5, "a device answered") { waits.value.count == 2 }
            let shown = try XCTUnwrap(waits.value.last?.code)
            XCTAssertEqual(shown.count, eight ? 8 : 4)
            XCTAssertEqual(waits.value.last, eight ? PairRun.Wait(line: "Type this code on your other device.", code: shown, there: true)
                                                        : PairRun.Wait(line: "Joining Teydra Lab as a new person. Type this code on Studio PC.", code: shown, there: true, pcName: "Studio PC"),
                           "with eight digits nothing of what that device says of itself")
            XCTAssertTrue(mine.remote.typedThere(shown))
            XCTAssertEqual(try done.get(timeout: 10).company?.companyPub, first.pub)
            XCTAssertEqual(waits.value.count, 2)
        }
    }

    /// While tries get lost the screen says that it goes on; a code that stands there stays.
    func testTheScreenSaysItIsStillTryingAndKeepsTheCode() throws {
        let relay = FakeRelay(), mine = pc(0x22, first), waits = Locked([PairRun.Wait]()), done = Future<Paired>()
        relay.addPc(mine)
        mine.remote.types = true
        relay.lostDials.value = 2
        let running = PairRun.start(code: SameNumber.digits, company: first.pub, name: "x", connector: relay, status: { wait in waits.with { $0.append(wait) } },
                                    done: { paired, reason in if let paired = paired { done.complete(paired) } else { done.fail(AutarkError(reason ?? "")) } })
        eventually(5, "a device answered") { waits.value.last?.code != nil }
        let again = PairRun.Wait(line: "No connection yet. Trying again, this can take half a minute…", code: nil)
        XCTAssertEqual(Array(waits.value.dropFirst().dropLast()), [again, again])
        running.lostTry()
        XCTAssertEqual(waits.value.count, 4)
        XCTAssertTrue(mine.remote.typedThere(try XCTUnwrap(waits.value.last?.code)))
        XCTAssertEqual(try done.get(timeout: 10).company?.companyPub, first.pub)
    }

    func testWithNoWayAtAllThePersonReadsWhatToDo() throws {
        let relay = FakeRelay(), mine = pc(0x22, first), reason = Future<String>()
        relay.addPc(mine)
        relay.lostDials.value = 99
        _ = PairRun.start(code: SameNumber.digits, company: first.pub, name: "x", connector: relay, status: { _ in }, done: { _, why in reason.complete(why ?? "") })
        XCTAssertEqual(try reason.get(timeout: 15), "This network lets no direct connection through. Connect this iPhone to the same Wi-Fi as the other device and join again.")
        XCTAssertNil(mine.remote.phoneDeviceIdSeen.value, "the other device heard nothing")
        XCTAssertEqual(relay.dials.value.count, 5)
    }

    func testTheLinesThePersonReadsWithAnOlderDevice() throws {
        for (key, opened) in [(first.pub, false), (first.pub, true), (nil, false)] as [(String?, Bool)] {
            let relay = FakeRelay(), mine = pc(0x22, first), waits = Locked([PairRun.Wait]()), done = Future<Paired>()
            relay.addPc(mine)
            let running = PairRun.start(code: SameNumber.digits, company: key, opened: opened, name: "x", connector: relay, status: { wait in waits.with { $0.append(wait) } },
                                        done: { paired, reason in if let paired = paired { done.complete(paired) } else { done.fail(AutarkError(reason ?? "")) } })
            eventually(5, "a device answered") { waits.value.count == 2 }
            if key == nil || opened {
                XCTAssertEqual(waits.value.last, PairRun.Wait(line: "Which code does your other device show?", code: nil, asks: true), "nothing of what that device says of itself")
                XCTAssertEqual(running.typed(mine.remote.code), .same)
                XCTAssertEqual(waits.value.last, PairRun.Wait(line: "Joining Teydra Lab as a new person. Now press Accept on Studio PC.", code: mine.remote.code))
            } else {
                XCTAssertEqual(waits.value.last, PairRun.Wait(line: "Joining Teydra Lab as a new person – accept it where the same code shows.", code: mine.remote.code))
            }
            mine.remote.decision.complete(true)
            XCTAssertEqual(try done.get(timeout: 10).company?.companyPub, first.pub)
        }
    }
}
